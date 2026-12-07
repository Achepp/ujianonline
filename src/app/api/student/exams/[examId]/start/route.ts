import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { logEvent, recordApiMetric } from "@/lib/logger";
import { isUuid, STANDARD_EXAM_DURATION_MINUTES } from "@/lib/supabase/server";

const SESSION_SELECT =
  "id, exam_id, student_id, started_at, submitted_at, expires_at, status, current_question_order, last_active_at";

export async function POST(
  _request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const startedAt = performance.now();
  const auth = await requireRole("student");
  if (!auth) {
    recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { examId } = await context.params;
  if (!isUuid(examId)) {
    recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Ujian belum dibuka atau sudah berakhir." },
      { status: 400 }
    );
  }

  const { supabase, user } = auth;
  const [{ data: exam }, { data: existingSession }] = await Promise.all([
    supabase
      .from("exams")
      .select(
        "id, course_id, title, duration_minutes, status, monitoring_config"
      )
      .eq("id", examId)
      .maybeSingle(),
    supabase
      .from("exam_sessions")
      .select(SESSION_SELECT)
      .eq("exam_id", examId)
      .eq("student_id", user.id)
      .maybeSingle(),
  ]);

  if (!exam || !["published", "ongoing"].includes(exam.status)) {
    recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, false);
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
    recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Anda tidak terdaftar pada mata kuliah ini." },
      { status: 403 }
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  let examSession = existingSession;

  if (!examSession) {
    const durationMinutes = Number(
      exam.duration_minutes ?? STANDARD_EXAM_DURATION_MINUTES
    );
    const expiresAt = new Date(
      now.getTime() + durationMinutes * 60 * 1000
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
      .select(SESSION_SELECT)
      .single();

    if (insErr && insErr.code === "23505") {
      const { data: refetched } = await supabase
        .from("exam_sessions")
        .select(SESSION_SELECT)
        .eq("exam_id", exam.id)
        .eq("student_id", user.id)
        .maybeSingle();
      examSession = refetched;
    } else if (insErr || !createdSession) {
      logEvent("error", "api_error", "Failed to create exam_session", {
        exam_id: exam.id,
        student_id: user.id,
        error: insErr?.message,
      });
      recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, false);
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
        .select(SESSION_SELECT)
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
        .select(SESSION_SELECT)
        .single();
      if (activeSession) examSession = activeSession;
    }
  }

  if (!examSession) {
    recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, false);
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

  recordApiMetric("/api/student/exams/[examId]/start", performance.now() - startedAt, true);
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
