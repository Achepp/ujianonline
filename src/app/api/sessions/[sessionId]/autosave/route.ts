import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";

const autosaveSchema = z.object({
  question_id: z.string().min(1),
  answer_text: z.string(),
  current_question_order: z.number().int().min(1).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireRole("student");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { sessionId } = await context.params;
  if (!isUuid(sessionId)) {
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  try {
    const body = await request.json();
    const parsed = autosaveSchema.safeParse(body);
    if (!parsed.success || !isUuid(parsed.data.question_id)) {
      return NextResponse.json(
        { error: "Format jawaban tidak valid." },
        { status: 400 }
      );
    }

    const { supabase, user } = auth;
    const { data: examSession } = await supabase
      .from("exam_sessions")
      .select("id, status, expires_at")
      .eq("id", sessionId)
      .eq("student_id", user.id)
      .maybeSingle();

    if (!examSession) {
      return NextResponse.json(
        { error: "Sesi ujian tidak ditemukan." },
        { status: 404 }
      );
    }

    if (
      examSession.status === "submitted" ||
      examSession.status === "time_expired"
    ) {
      return NextResponse.json(
        { error: "Sesi ujian sudah dikumpulkan dan terkunci." },
        { status: 409 }
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const isExpired =
      now.getTime() >= new Date(examSession.expires_at).getTime();

    const { error: ansErr } = await supabase.from("answers").upsert(
      {
        session_id: sessionId,
        question_id: parsed.data.question_id,
        answer_text: parsed.data.answer_text,
        last_saved_at: nowIso,
      },
      { onConflict: "session_id,question_id" }
    );

    if (ansErr) {
      return NextResponse.json(
        { error: "Gagal menyimpan jawaban." },
        { status: 500 }
      );
    }

    const sessionUpdates: Record<string, unknown> = {
      last_active_at: nowIso,
      status: isExpired ? "time_expired" : "active",
    };
    if (parsed.data.current_question_order) {
      sessionUpdates.current_question_order =
        parsed.data.current_question_order;
    }
    if (isExpired) {
      sessionUpdates.submitted_at = nowIso;
      await supabase
        .from("answers")
        .update({ submitted_at: nowIso })
        .eq("session_id", sessionId);
    }

    await supabase
      .from("exam_sessions")
      .update(sessionUpdates)
      .eq("id", sessionId);

    const remainingSeconds = Math.max(
      0,
      Math.floor(
        (new Date(examSession.expires_at).getTime() - now.getTime()) / 1000
      )
    );

    return NextResponse.json({
      status: 200,
      saved_at: nowIso,
      expired: isExpired,
      remaining_seconds: remainingSeconds,
    });
  } catch {
    return NextResponse.json(
      { error: "Gagal menyimpan jawaban." },
      { status: 500 }
    );
  }
}
