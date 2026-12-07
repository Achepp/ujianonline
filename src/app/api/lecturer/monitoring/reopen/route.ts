import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { logEvent, recordApiMetric } from "@/lib/logger";
import { publishStudentNotification } from "@/lib/notification-hub";
import {
  createSupabaseAdminClient,
  insertAuditLog,
  isUuid,
} from "@/lib/supabase/server";

const reopenSchema = z.object({
  session_id: z.string().min(1),
  extra_minutes: z.coerce.number().int().min(0).max(180).optional().default(0),
  reason: z.string().trim().max(300).optional().default(""),
});

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await requireRole("lecturer");
  if (!auth) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Payload tidak valid." }, { status: 400 });
  }

  const parsed = reopenSchema.safeParse(body);
  if (!parsed.success) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Permintaan tidak valid." },
      { status: 400 }
    );
  }

  const { session_id: sessionId, extra_minutes: extraMinutes, reason } = parsed.data;
  if (!isUuid(sessionId)) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "ID sesi ujian tidak valid." },
      { status: 400 }
    );
  }

  const { supabase, user } = auth;

  const { data: examSession } = await supabase
    .from("exam_sessions")
    .select("id, exam_id, student_id, status, expires_at, submitted_at")
    .eq("id", sessionId)
    .maybeSingle();

  if (!examSession) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { data: exam } = await supabase
    .from("exams")
    .select("id, course_id, title, status, duration_minutes")
    .eq("id", examSession.exam_id)
    .maybeSingle();

  if (!exam) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Data ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", exam.course_id)
    .eq("lecturer_id", user.id)
    .maybeSingle();

  if (!course) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Anda tidak memiliki akses untuk membuka ulang sesi ujian ini." },
      { status: 403 }
    );
  }

  if (exam.status !== "published" && exam.status !== "ongoing") {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      {
        error:
          "Ujian harus berstatus aktif (published/ongoing) untuk membuka ulang sesi mahasiswa.",
      },
      { status: 400 }
    );
  }

  if (
    examSession.status !== "submitted" &&
    examSession.status !== "time_expired"
  ) {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Sesi mahasiswa masih aktif dan tidak perlu dibuka ulang." },
      { status: 400 }
    );
  }

  const { data: existingGrade } = await supabase
    .from("grades")
    .select("id, grading_status")
    .eq("session_id", examSession.id)
    .maybeSingle();

  if (existingGrade?.grading_status === "approved") {
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      {
        error:
          "Sesi ini sudah memiliki nilai final (approved) sehingga tidak dapat dibuka ulang.",
      },
      { status: 409 }
    );
  }

  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const existingExpiresMs = new Date(String(examSession.expires_at)).getTime();

  let nextExpiresIso: string;
  if (extraMinutes > 0) {
    const baseMs = Math.max(
      nowMs,
      Number.isFinite(existingExpiresMs) ? existingExpiresMs : nowMs
    );
    nextExpiresIso = new Date(baseMs + extraMinutes * 60 * 1000).toISOString();
  } else {
    if (!Number.isFinite(existingExpiresMs) || existingExpiresMs <= nowMs) {
      recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
      return NextResponse.json(
        {
          error:
            "Waktu sesi mahasiswa sudah habis. Tambahkan waktu (menit) agar mahasiswa dapat melanjutkan ujian.",
        },
        { status: 400 }
      );
    }
    nextExpiresIso = String(examSession.expires_at);
  }

  // Use service role client when available so reopen works before RLS update policies are re-applied
  const db = createSupabaseAdminClient() ?? supabase;

  const { data: updatedSession, error: reopenErr } = await db
    .from("exam_sessions")
    .update({
      status: "inactive",
      submitted_at: null,
      expires_at: nextExpiresIso,
      last_active_at: nowIso,
    })
    .eq("id", examSession.id)
    .select("id, status, expires_at, submitted_at")
    .maybeSingle();

  if (reopenErr || !updatedSession) {
    logEvent("error", "api_error", "Failed to reopen exam_session", {
      session_id: examSession.id,
      lecturer_id: user.id,
      error: reopenErr?.message ?? "No rows updated",
    });
    recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, false);
    return NextResponse.json(
      {
        error:
          "Gagal membuka ulang sesi ujian. Pastikan konfigurasi akses database sudah sesuai.",
      },
      { status: 500 }
    );
  }

  const { error: resetAnsErr } = await db
    .from("answers")
    .update({ submitted_at: null })
    .eq("session_id", examSession.id);

  if (resetAnsErr) {
    logEvent("warn", "api_error", "Failed to clear answers.submitted_at on reopen", {
      session_id: examSession.id,
      error: resetAnsErr.message,
    });
  }

  if (existingGrade && existingGrade.grading_status !== "approved") {
    const { error: delGradeErr } = await db
      .from("grades")
      .delete()
      .eq("id", existingGrade.id);
    if (delGradeErr) {
      logEvent("warn", "api_error", "Failed to delete non-approved grade on reopen", {
        session_id: examSession.id,
        grade_id: existingGrade.id,
        error: delGradeErr.message,
      });
    }
  }

  try {
    const notifMessage = `Sesi ujian "${exam.title}" telah dibuka ulang oleh dosen${
      extraMinutes > 0 ? ` dengan tambahan waktu ${extraMinutes} menit` : ""
    }. Silakan masuk kembali untuk melanjutkan pengerjaan.${
      reason ? ` Catatan: ${reason}` : ""
    }`;

    const { data: notification } = await supabase
      .from("student_notifications")
      .insert({
        exam_id: exam.id,
        student_id: examSession.student_id,
        sender_id: user.id,
        sender_name: user.full_name,
        message: notifMessage,
      })
      .select("*")
      .single();

    if (notification) {
      publishStudentNotification({
        ...notification,
        exam_title: exam.title,
      });
    }
  } catch {
    // Notification failure must not fail the session reopen
  }

  await insertAuditLog(supabase, {
    user_id: user.id,
    action: "exam_session_reopened",
    entity_type: "exam_session",
    entity_id: examSession.id,
    metadata: {
      exam_id: exam.id,
      student_id: examSession.student_id,
      previous_status: examSession.status,
      extra_minutes: extraMinutes,
      reason: reason || null,
      new_expires_at: nextExpiresIso,
    },
  });

  const remainingSeconds = Math.max(
    0,
    Math.floor((new Date(nextExpiresIso).getTime() - nowMs) / 1000)
  );

  recordApiMetric("/api/lecturer/monitoring/reopen", performance.now() - startedAt, true);
  return NextResponse.json({
    ok: true,
    session: updatedSession,
    remaining_seconds: remainingSeconds,
  });
}
