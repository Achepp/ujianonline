import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format");
  const examIdFilter = searchParams.get("examId");
  const { supabase, user } = auth;

  const { data: lecturerCourses } = await supabase
    .from("courses")
    .select("id, course_name, course_code")
    .eq("lecturer_id", user.id);

  const coursesList = lecturerCourses ?? [];
  const courseIds = coursesList.map((c) => c.id);

  let lecturerExams: Array<{ id: string; course_id: string; title: string }> =
    [];
  if (courseIds.length > 0) {
    const { data: examsData } = await supabase
      .from("exams")
      .select("id, course_id, title")
      .in("course_id", courseIds)
      .order("created_at", { ascending: false });
    lecturerExams = examsData ?? [];
  }

  const examIds = lecturerExams.map((e) => e.id);
  const targetExamIds =
    examIdFilter && isUuid(examIdFilter)
      ? examIds.includes(examIdFilter)
        ? [examIdFilter]
        : []
      : examIds;

  let sessionsList: Array<Record<string, unknown>> = [];
  if (targetExamIds.length > 0) {
    const { data: sessionsData } = await supabase
      .from("exam_sessions")
      .select("*")
      .in("exam_id", targetExamIds)
      .order("started_at", { ascending: false });
    sessionsList = sessionsData ?? [];
  }

  const sessionIds = sessionsList.map((s) => String(s.id));
  const studentIds = Array.from(
    new Set(sessionsList.map((s) => String(s.student_id)))
  );

  const [usersRes, gradesRes, actRes] = await Promise.all([
    studentIds.length > 0
      ? supabase
          .from("users")
          .select("id, full_name, email, student_number")
          .in("id", studentIds)
      : Promise.resolve({
          data: [] as Array<{
            id: string;
            full_name: string;
            email: string;
            student_number: string | null;
          }>,
        }),
    sessionIds.length > 0
      ? supabase
          .from("grades")
          .select("session_id, total_score, grading_status")
          .in("session_id", sessionIds)
      : Promise.resolve({
          data: [] as Array<{
            session_id: string;
            total_score: number;
            grading_status: string;
          }>,
        }),
    sessionIds.length > 0
      ? supabase
          .from("activity_logs")
          .select("session_id, severity")
          .in("session_id", sessionIds)
      : Promise.resolve({
          data: [] as Array<{ session_id: string; severity: string }>,
        }),
  ]);

  const examMap = new Map(lecturerExams.map((e) => [e.id, e]));
  const courseMap = new Map(coursesList.map((c) => [c.id, c]));
  const studentMap = new Map((usersRes.data ?? []).map((u) => [u.id, u]));
  const gradeMap = new Map(
    (gradesRes.data ?? []).map((g) => [
      g.session_id,
      { ...g, total_score: Number(g.total_score) },
    ])
  );
  const activityStatsMap = new Map<
    string,
    { total: number; high: number }
  >();
  for (const act of actRes.data ?? []) {
    const stat = activityStatsMap.get(act.session_id) ?? { total: 0, high: 0 };
    stat.total += 1;
    if (act.severity === "high") stat.high += 1;
    activityStatsMap.set(act.session_id, stat);
  }

  const rows = sessionsList.map((s) => {
    const sessionId = String(s.id);
    const examId = String(s.exam_id);
    const studentId = String(s.student_id);
    const exam = examMap.get(examId);
    const course = exam ? courseMap.get(exam.course_id) : undefined;
    const student = studentMap.get(studentId);
    const grade = gradeMap.get(sessionId);
    const actStat = activityStatsMap.get(sessionId);

    return {
      session_id: sessionId,
      course_code: course?.course_code ?? "",
      course_name: course?.course_name ?? "",
      exam_id: examId,
      exam_title: exam?.title ?? "",
      student_number: student?.student_number ?? "-",
      student_name: student?.full_name ?? "Mahasiswa",
      student_email: student?.email ?? "",
      session_status: String(s.status),
      submitted_at: (s.submitted_at as string | null) ?? "",
      total_score: grade ? grade.total_score : null,
      grading_status: grade ? grade.grading_status : "pending",
      activity_count: actStat?.total ?? 0,
      high_severity_count: actStat?.high ?? 0,
    };
  });

  if (format === "csv") {
    const header = [
      "Kode MK",
      "Mata Kuliah",
      "Ujian",
      "NIM",
      "Nama Mahasiswa",
      "Status Sesi",
      "Waktu Submit",
      "Total Nilai",
      "Status Penilaian",
      "Jumlah Aktivitas",
      "Aktivitas Tinggi",
    ];
    const csvLines = [
      header.join(","),
      ...rows.map((r) =>
        [
          r.course_code,
          r.course_name,
          r.exam_title,
          r.student_number,
          r.student_name,
          r.session_status,
          r.submitted_at,
          r.total_score ?? "",
          r.grading_status,
          r.activity_count,
          r.high_severity_count,
        ]
          .map((val) => `"${String(val).replace(/"/g, '""')}"`)
          .join(",")
      ),
    ];

    return new NextResponse(csvLines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="smart-exam-report-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }

  const { data: auditRows } = await supabase
    .from("audit_logs")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(30);

  const auditLogs = (auditRows ?? []).map((log) => ({
    ...log,
    actor_name: user.full_name,
  }));

  const gradedScores = rows
    .map((r) => r.total_score)
    .filter((n): n is number => typeof n === "number");
  const averageScore =
    gradedScores.length > 0
      ? Math.round(
          (gradedScores.reduce((acc, v) => acc + v, 0) / gradedScores.length) *
            10
        ) / 10
      : null;

  return NextResponse.json({
    exams: lecturerExams.map((e) => ({ id: e.id, title: e.title })),
    summary: {
      total_sessions: rows.length,
      approved_count: rows.filter((r) => r.grading_status === "approved")
        .length,
      average_score: averageScore,
      total_flagged_activities: rows.reduce(
        (acc, r) => acc + r.activity_count,
        0
      ),
    },
    rows,
    audit_logs: auditLogs,
  });
}
