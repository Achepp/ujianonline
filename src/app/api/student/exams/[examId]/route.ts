import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";

export async function GET(
  _request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const session = await requireRole("student");
  if (!session) {
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { examId } = await context.params;
  if (!isUuid(examId)) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { supabase, user } = session;
  const { data: exam } = await supabase
    .from("exams")
    .select(
      "id, course_id, title, description, instructions, duration_minutes, start_time, end_time, status, monitoring_config"
    )
    .eq("id", examId)
    .maybeSingle();

  if (!exam || !["published", "ongoing", "completed"].includes(exam.status)) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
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
      { error: "Anda tidak terdaftar pada mata kuliah ujian ini." },
      { status: 403 }
    );
  }

  const [{ data: course }, { count: questionCount }, { data: examSession }] =
    await Promise.all([
      supabase
        .from("courses")
        .select("course_name, course_code")
        .eq("id", exam.course_id)
        .maybeSingle(),
      supabase
        .from("questions")
        .select("id", { count: "exact", head: true })
        .eq("exam_id", exam.id),
      supabase
        .from("exam_sessions")
        .select("id, status, started_at, expires_at, submitted_at")
        .eq("exam_id", exam.id)
        .eq("student_id", user.id)
        .maybeSingle(),
    ]);

  // STRICT: No rubrics, no grades, no other students' data
  return NextResponse.json({
    exam: {
      id: exam.id,
      title: exam.title,
      description: exam.description ?? "",
      instructions: exam.instructions ?? "",
      duration_minutes: Number(exam.duration_minutes ?? 60),
      start_time: exam.start_time,
      end_time: exam.end_time,
      status: exam.status,
      monitoring_config: exam.monitoring_config,
      question_count: questionCount ?? 0,
      course_name: course?.course_name ?? "",
      course_code: course?.course_code ?? "",
    },
    session: examSession
      ? {
          id: examSession.id,
          status: examSession.status,
          started_at: examSession.started_at,
          expires_at: examSession.expires_at,
          submitted_at: examSession.submitted_at,
        }
      : null,
  });
}
