import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const session = await requireRole("student");
  if (!session) {
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }

  const { supabase, user } = session;

  try {
    await supabase.rpc("claim_pending_invitations");
  } catch {
    // Ignore if RPC not yet deployed
  }

  const { data: memberships } = await supabase
    .from("course_members")
    .select("course_id")
    .eq("student_id", user.id)
    .eq("enrollment_status", "active");

  const enrolledCourseIds = (memberships ?? []).map((m) => m.course_id);

  if (enrolledCourseIds.length === 0) {
    return NextResponse.json({
      student: user,
      selectedCourseId: session.courseId ?? null,
      courses: [],
      exams: [],
    });
  }

  const [{ data: coursesData }, { data: examsData }] = await Promise.all([
    supabase
      .from("courses")
      .select("id, course_name, course_code, description, lecturer_id")
      .in("id", enrolledCourseIds),
    supabase
      .from("exams")
      .select(
        "id, course_id, title, description, duration_minutes, start_time, end_time, status"
      )
      .in("course_id", enrolledCourseIds)
      .in("status", ["published", "ongoing", "completed"])
      .order("start_time", { ascending: true }),
  ]);

  const coursesList = coursesData ?? [];
  const examsList = examsData ?? [];

  const lecturerIds = Array.from(
    new Set(coursesList.map((c) => c.lecturer_id))
  );
  const lecturerMap = new Map<string, string>();
  if (lecturerIds.length > 0) {
    const { data: lecturers } = await supabase
      .from("users")
      .select("id, full_name")
      .in("id", lecturerIds);
    for (const lec of lecturers ?? []) {
      lecturerMap.set(lec.id, lec.full_name);
    }
  }

  const examIds = examsList.map((e) => e.id);
  let questionsList: Array<{ id: string; exam_id: string }> = [];
  let sessionsList: Array<{
    exam_id: string;
    status: string;
    submitted_at: string | null;
  }> = [];

  if (examIds.length > 0) {
    const [{ data: qData }, { data: sData }] = await Promise.all([
      supabase.from("questions").select("id, exam_id").in("exam_id", examIds),
      supabase
        .from("exam_sessions")
        .select("exam_id, status, submitted_at")
        .eq("student_id", user.id)
        .in("exam_id", examIds),
    ]);
    questionsList = qData ?? [];
    sessionsList = sData ?? [];
  }

  const courseMap = new Map(coursesList.map((c) => [c.id, c]));

  const courses = coursesList.map((c) => ({
    id: c.id,
    course_name: c.course_name,
    course_code: c.course_code,
    description: c.description ?? "",
    lecturer_name: lecturerMap.get(c.lecturer_id) ?? "Dosen Pengampu",
  }));

  // STRICT: Zero grade or rubric fields returned to students
  const exams = examsList.map((e) => {
    const course = courseMap.get(e.course_id);
    const questionCount = questionsList.filter(
      (q) => q.exam_id === e.id
    ).length;
    const examSession = sessionsList.find((s) => s.exam_id === e.id);

    return {
      id: e.id,
      course_id: e.course_id,
      course_name: course?.course_name ?? "",
      course_code: course?.course_code ?? "",
      title: e.title,
      description: e.description ?? "",
      duration_minutes: Number(e.duration_minutes ?? 60),
      start_time: e.start_time,
      end_time: e.end_time,
      status: e.status,
      question_count: questionCount,
      session_status: examSession?.status ?? "not_started",
      submitted_at: examSession?.submitted_at ?? null,
    };
  });

  return NextResponse.json({
    student: user,
    selectedCourseId: session.courseId ?? null,
    courses,
    exams,
  });
}
