import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { recordApiMetric } from "@/lib/logger";

export async function GET() {
  const startedAt = performance.now();
  const session = await requireRole("student");
  if (!session) {
    recordApiMetric("/api/student/dashboard", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }

  const { supabase, user } = session;

  const { data: memberships } = await supabase
    .from("course_members")
    .select("course_id")
    .eq("student_id", user.id)
    .eq("enrollment_status", "active");

  const enrolledCourseIds = (memberships ?? []).map((m) => m.course_id);

  if (enrolledCourseIds.length === 0) {
    recordApiMetric("/api/student/dashboard", performance.now() - startedAt, true);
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
  const examIds = examsList.map((e) => e.id);

  const [lecturersRes, questionsRes, sessionsRes] = await Promise.all([
    lecturerIds.length > 0
      ? supabase.from("users").select("id, full_name").in("id", lecturerIds)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string }> }),
    examIds.length > 0
      ? supabase.from("questions").select("id, exam_id").in("exam_id", examIds)
      : Promise.resolve({ data: [] as Array<{ id: string; exam_id: string }> }),
    examIds.length > 0
      ? supabase
          .from("exam_sessions")
          .select("exam_id, status, submitted_at")
          .eq("student_id", user.id)
          .in("exam_id", examIds)
      : Promise.resolve({
          data: [] as Array<{
            exam_id: string;
            status: string;
            submitted_at: string | null;
          }>,
        }),
  ]);

  const lecturerMap = new Map<string, string>();
  for (const lec of lecturersRes.data ?? []) {
    lecturerMap.set(lec.id, lec.full_name);
  }

  const questionCountByExam = new Map<string, number>();
  for (const q of questionsRes.data ?? []) {
    questionCountByExam.set(
      q.exam_id,
      (questionCountByExam.get(q.exam_id) ?? 0) + 1
    );
  }

  const sessionByExam = new Map<
    string,
    { status: string; submitted_at: string | null }
  >();
  for (const s of sessionsRes.data ?? []) {
    sessionByExam.set(s.exam_id, {
      status: s.status,
      submitted_at: s.submitted_at,
    });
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
    const examSession = sessionByExam.get(e.id);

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
      question_count: questionCountByExam.get(e.id) ?? 0,
      session_status: examSession?.status ?? "not_started",
      submitted_at: examSession?.submitted_at ?? null,
    };
  });

  recordApiMetric("/api/student/dashboard", performance.now() - startedAt, true);
  return NextResponse.json({
    student: user,
    selectedCourseId: session.courseId ?? null,
    courses,
    exams,
  });
}
