import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { logEvent, recordApiMetric } from "@/lib/logger";
import { insertAuditLog, isUuid } from "@/lib/supabase/server";
import { stripHtml } from "@/lib/utils";

const submitSchema = z.object({
  reason: z.enum(["manual", "time_expired"]).optional().default("manual"),
  answers: z
    .array(
      z.object({
        question_id: z.string(),
        answer_text: z.string().max(100_000),
      })
    )
    .max(100)
    .optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const startedAt = performance.now();
  const auth = await requireRole("student");
  if (!auth) {
    recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { sessionId } = await context.params;
  if (!isUuid(sessionId)) {
    recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  let payload: z.infer<typeof submitSchema> = { reason: "manual" };
  try {
    const body = await request.json();
    const parsed = submitSchema.safeParse(body);
    if (parsed.success) payload = parsed.data;
  } catch {
    // Allow empty body submit
  }

  const { supabase, user } = auth;
  const { data: examSession } = await supabase
    .from("exam_sessions")
    .select("id, exam_id, status, submitted_at")
    .eq("id", sessionId)
    .eq("student_id", user.id)
    .maybeSingle();

  if (!examSession) {
    recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  // Idempotent submit: already submitted returns existing timestamp without duplicating
  if (
    examSession.status === "submitted" ||
    examSession.status === "time_expired"
  ) {
    recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, true);
    return NextResponse.json({
      ok: true,
      submitted_at: examSession.submitted_at,
      already_submitted: true,
    });
  }

  // Prevent accidental blank manual submission while always allowing time_expired auto-submit
  if (payload.reason === "manual") {
    const [{ count: questionCount }, { data: existingAnswers }] =
      await Promise.all([
        supabase
          .from("questions")
          .select("id", { count: "exact", head: true })
          .eq("exam_id", examSession.exam_id),
        supabase
          .from("answers")
          .select("question_id, answer_text")
          .eq("session_id", sessionId),
      ]);

    const effectiveAnswers = new Map<string, string>();
    for (const ans of existingAnswers ?? []) {
      effectiveAnswers.set(String(ans.question_id), String(ans.answer_text ?? ""));
    }
    if (payload.answers) {
      for (const item of payload.answers) {
        if (isUuid(item.question_id)) {
          effectiveAnswers.set(item.question_id, item.answer_text);
        }
      }
    }

    let effectiveAnsweredCount = 0;
    for (const text of effectiveAnswers.values()) {
      if (stripHtml(text).length > 0) {
        effectiveAnsweredCount += 1;
      }
    }

    if ((questionCount ?? 0) > 0 && effectiveAnsweredCount === 0) {
      recordApiMetric(
        "/api/sessions/[sessionId]/submit",
        performance.now() - startedAt,
        false
      );
      return NextResponse.json(
        {
          error:
            "Minimal 1 soal harus diisi sebelum mengumpulkan ujian secara manual.",
        },
        { status: 400 }
      );
    }
  }

  const nowIso = new Date().toISOString();

  if (payload.answers && payload.answers.length > 0) {
    const deduped = new Map<string, string>();
    for (const item of payload.answers) {
      if (isUuid(item.question_id)) {
        deduped.set(item.question_id, item.answer_text);
      }
    }

    const answerUpserts = Array.from(deduped.entries()).map(
      ([questionId, answerText]) => ({
        session_id: sessionId,
        question_id: questionId,
        answer_text: answerText,
        last_saved_at: nowIso,
        submitted_at: nowIso,
      })
    );

    if (answerUpserts.length > 0) {
      const { error: upAnsErr } = await supabase
        .from("answers")
        .upsert(answerUpserts, { onConflict: "session_id,question_id" });
      if (upAnsErr) {
        logEvent("error", "api_error", "Submit answers upsert failed", {
          session_id: sessionId,
          error: upAnsErr.message,
        });
        recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, false);
        return NextResponse.json(
          { error: "Gagal menyimpan jawaban akhir." },
          { status: 500 }
        );
      }
    }
  }

  const nextStatus =
    payload.reason === "time_expired" ? "time_expired" : "submitted";

  const [{ error: markAnsErr }, { error: upErr }] = await Promise.all([
    supabase
      .from("answers")
      .update({ submitted_at: nowIso })
      .eq("session_id", sessionId)
      .is("submitted_at", null),
    supabase
      .from("exam_sessions")
      .update({
        status: nextStatus,
        submitted_at: nowIso,
        last_active_at: nowIso,
      })
      .eq("id", sessionId),
  ]);

  if (markAnsErr) {
    logEvent("warn", "api_error", "Failed to stamp submitted_at on answers", {
      session_id: sessionId,
      error: markAnsErr.message,
    });
  }

  if (upErr) {
    logEvent("error", "api_error", "Failed to finalize exam_session on submit", {
      session_id: sessionId,
      error: upErr.message,
    });
    recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Gagal mengumpulkan ujian." },
      { status: 500 }
    );
  }

  await insertAuditLog(supabase, {
    user_id: user.id,
    action: "exam_submitted",
    entity_type: "exam_session",
    entity_id: sessionId,
    metadata: { reason: payload.reason },
  });

  recordApiMetric("/api/sessions/[sessionId]/submit", performance.now() - startedAt, true);
  // STRICT: Confirmation only, zero grade data (never read/write grades here)
  return NextResponse.json({
    ok: true,
    submitted_at: nowIso,
    already_submitted: false,
  });
}
