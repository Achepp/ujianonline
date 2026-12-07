import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid, STANDARD_EXAM_DURATION_MINUTES } from "@/lib/supabase/server";

export async function POST(
  _request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireRole("student");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { examId } = await context.params;
  if (!isUuid(examId)) {
    return NextResponse.json(
      { error: "Ujian belum dibuka atau sudah berakhir." },
      { status: 400 }
    );
  }

  const { supabase, user } = auth;
  const { data: exam } = await supabase
    .from("exams")
    .select(
      "id, course_id, title, duration_minutes, status, monitoring_config"
    )
    .eq("id", examId)
    .maybeSingle();

  if (!exam || !["published", "ongoing"].includes(exam.status)) {
    return NextResponse.json(
      { error: "Ujian belum dibuka atau sudah berakhir." },
      { status: 400 }
    );
  }

  const { data: enrolled } = await supabase
    .from("course_members")
    .select("id")
    .eq("course_id", exam.course_id)
    .eq("student_id", user.id)
    .eq("enrollment_status", "active")
    .maybeSingle();

  if (!enrolled) {
    return NextResponse.json(
      { error: "Anda tidak terdaftar pada mata kuliah ini." },
      { status: 403 }
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();

  let { data: examSession } = await supabase
    .from("exam_sessions")
    .select("*")
    .eq("exam_id", exam.id)
    .eq("student_id", user.id)
    .maybeSingle();

  if (!examSession) {
    const expiresAt = new Date(
      now.getTime() + STANDARD_EXAM_DURATION_MINUTES * 60 * 1000
    ).toISOString();

    const { data: createdSession, error: insErr } = await supabase
      .from("exam_sessions")
      .insert({
        exam_id: exam.id,
        student_id: user.id,
        started_at: nowIso,
        submitted_at: null,
        expires_at: expiresAt,
        status: "active",
        current_question_order: 1,
        last_active_at: nowIso,
      })
      .select("*")
      .single();

    if (insErr && insErr.code === "23505") {
      const { data: refetched } = await supabase
        .from("exam_sessions")
        .select("*")
        .eq("exam_id", exam.id)
        .eq("student_id", user.id)
        .maybeSingle();
      examSession = refetched;
    } else if (insErr || !createdSession) {
      return NextResponse.json(
        { error: "Gagal memulai sesi ujian." },
        { status: 500 }
      );
    } else {
      examSession = createdSession;
    }
  } else if (
    examSession.status !== "submitted" &&
    examSession.status !== "time_expired"
  ) {
    if (now.getTime() >= new Date(examSession.expires_at).getTime()) {
      const { data: expiredSession } = await supabase
        .from("exam_sessions")
        .update({
          status: "time_expired",
          submitted_at: examSession.submitted_at ?? nowIso,
        })
        .eq("id", examSession.id)
        .select("*")
        .single();
      if (expiredSession) examSession = expiredSession;
    } else {
      const { data: activeSession } = await supabase
        .from("exam_sessions")
        .update({
          status: "active",
          last_active_at: nowIso,
        })
        .eq("id", examSession.id)
        .select("*")
        .single();
      if (activeSession) examSession = activeSession;
    }
  }

  if (!examSession) {
    return NextResponse.json(
      { error: "Sesi ujian tidak dapat dimuat." },
      { status: 500 }
    );
  }

  const [{ data: course }, { data: questionsData }, { data: answersData }] =
    await Promise.all([
      supabase
        .from("courses")
        .select("id, course_name, course_code")
        .eq("id", exam.course_id)
        .maybeSingle(),
      // STRICT: Only question text & order — NEVER rubrics
      supabase
        .from("questions")
        .select("id, question_text, question_order, weight")
        .eq("exam_id", exam.id)
        .order("question_order", { ascending: true }),
      supabase
        .from("answers")
        .select("question_id, answer_text, last_saved_at")
        .eq("session_id", examSession.id),
    ]);

  const remainingSeconds = Math.max(
    0,
    Math.floor((new Date(examSession.expires_at).getTime() - now.getTime()) / 1000)
  );

  return NextResponse.json({
    server_now: nowIso,
    remaining_seconds: remainingSeconds,
    course: {
      id: course?.id ?? "",
      course_name: course?.course_name ?? "",
      course_code: course?.course_code ?? "",
    },
    exam: {
      id: exam.id,
      title: exam.title,
      duration_minutes: Number(
        exam.duration_minutes ?? STANDARD_EXAM_DURATION_MINUTES
      ),
      monitoring_config: exam.monitoring_config,
    },
    session: examSession,
    questions: (questionsData ?? []).map((q) => ({
      ...q,
      weight: Number(q.weight),
    })),
    answers: answersData ?? [],
  });
}
