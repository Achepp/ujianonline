import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { logEvent, recordApiMetric } from "@/lib/logger";
import { isUuid } from "@/lib/supabase/server";

const answerItemSchema = z.object({
  question_id: z.string().min(1),
  answer_text: z.string().max(100_000, "Jawaban melebihi batas maksimum 100.000 karakter."),
  client_updated_at: z.string().optional(),
});

const singleAutosaveSchema = answerItemSchema.extend({
  current_question_order: z.number().int().min(1).optional(),
});

const batchAutosaveSchema = z.object({
  answers: z.array(answerItemSchema).min(1).max(50),
  current_question_order: z.number().int().min(1).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const startedAt = performance.now();
  const auth = await requireRole("student");
  if (!auth) {
    recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { sessionId } = await context.params;
  if (!isUuid(sessionId)) {
    recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  try {
    const body = await request.json();

    let items: Array<z.infer<typeof answerItemSchema>> = [];
    let currentQuestionOrder: number | undefined;

    if (body && Array.isArray(body.answers)) {
      const parsedBatch = batchAutosaveSchema.safeParse(body);
      if (!parsedBatch.success) {
        recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
        return NextResponse.json(
          { error: parsedBatch.error.issues[0]?.message ?? "Format batch jawaban tidak valid." },
          { status: 400 }
        );
      }
      items = parsedBatch.data.answers;
      currentQuestionOrder = parsedBatch.data.current_question_order;
    } else {
      const parsedSingle = singleAutosaveSchema.safeParse(body);
      if (!parsedSingle.success) {
        recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
        return NextResponse.json(
          { error: parsedSingle.error.issues[0]?.message ?? "Format jawaban tidak valid." },
          { status: 400 }
        );
      }
      items = [
        {
          question_id: parsedSingle.data.question_id,
          answer_text: parsedSingle.data.answer_text,
          client_updated_at: parsedSingle.data.client_updated_at,
        },
      ];
      currentQuestionOrder = parsedSingle.data.current_question_order;
    }

    // Validate UUIDs & deduplicate by question_id (last write wins)
    const deduped = new Map<string, string>();
    for (const item of items) {
      if (!isUuid(item.question_id)) {
        recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
        return NextResponse.json(
          { error: "ID soal tidak valid." },
          { status: 400 }
        );
      }
      deduped.set(item.question_id, item.answer_text);
    }

    const { supabase, user } = auth;
    const { data: examSession } = await supabase
      .from("exam_sessions")
      .select("id, status, expires_at")
      .eq("id", sessionId)
      .eq("student_id", user.id)
      .maybeSingle();

    if (!examSession) {
      recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Sesi ujian tidak ditemukan." },
        { status: 404 }
      );
    }

    if (
      examSession.status === "submitted" ||
      examSession.status === "time_expired"
    ) {
      recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Sesi ujian sudah dikumpulkan dan terkunci." },
        { status: 409 }
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const isExpired =
      now.getTime() >= new Date(examSession.expires_at).getTime();

    const answerUpserts = Array.from(deduped.entries()).map(
      ([questionId, answerText]) => ({
        session_id: sessionId,
        question_id: questionId,
        answer_text: answerText,
        last_saved_at: nowIso,
        ...(isExpired ? { submitted_at: nowIso } : {}),
      })
    );

    const sessionUpdates: Record<string, unknown> = {
      last_active_at: nowIso,
      status: isExpired ? "time_expired" : "active",
    };
    if (currentQuestionOrder) {
      sessionUpdates.current_question_order = currentQuestionOrder;
    }
    if (isExpired) {
      sessionUpdates.submitted_at = nowIso;
    }

    const [{ error: ansErr }, { error: sessErr }] = await Promise.all([
      supabase
        .from("answers")
        .upsert(answerUpserts, { onConflict: "session_id,question_id" }),
      supabase
        .from("exam_sessions")
        .update(sessionUpdates)
        .eq("id", sessionId),
    ]);

    if (ansErr) {
      logEvent("error", "autosave_failure", "Supabase answers upsert failed", {
        session_id: sessionId,
        student_id: user.id,
        count: answerUpserts.length,
        error: ansErr.message,
      });
      recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Gagal menyimpan jawaban." },
        { status: 500 }
      );
    }

    if (sessErr) {
      logEvent("warn", "autosave_failure", "Session heartbeat update failed", {
        session_id: sessionId,
        error: sessErr.message,
      });
    }

    if (isExpired) {
      await supabase
        .from("answers")
        .update({ submitted_at: nowIso })
        .eq("session_id", sessionId);
    }

    const remainingSeconds = Math.max(
      0,
      Math.floor(
        (new Date(examSession.expires_at).getTime() - now.getTime()) / 1000
      )
    );

    recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, true);
    return NextResponse.json({
      status: 200,
      saved_count: answerUpserts.length,
      saved_at: nowIso,
      updated_at: nowIso,
      expired: isExpired,
      remaining_seconds: remainingSeconds,
    });
  } catch (err) {
    logEvent("error", "autosave_failure", "Unhandled autosave exception", {
      session_id: sessionId,
      error: err instanceof Error ? err.message : "unknown",
    });
    recordApiMetric("/api/sessions/[sessionId]/autosave", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Gagal menyimpan jawaban." },
      { status: 500 }
    );
  }
}
