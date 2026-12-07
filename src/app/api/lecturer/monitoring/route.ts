import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";
import { stripHtml } from "@/lib/utils";

export async function GET(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const selectedExamId = searchParams.get("examId");
  const { supabase, user } = auth;

  const { data: lecturerCourses } = await supabase
    .from("courses")
    .select("id, course_name, course_code")
    .eq("lecturer_id", user.id);

  const coursesList = lecturerCourses ?? [];
  const courseIds = coursesList.map((c) => c.id);

  let lecturerExams: Array<Record<string, unknown>> = [];
  if (courseIds.length > 0) {
    const { data: examsData } = await supabase
      .from("exams")
      .select("id, course_id, title, status, duration_minutes, created_at")
      .in("course_id", courseIds)
      .order("created_at", { ascending: false });
    lecturerExams = examsData ?? [];
  }

  const targetExam =
    (selectedExamId && isUuid(selectedExamId)
      ? lecturerExams.find((e) => e.id === selectedExamId)
      : lecturerExams.find((e) => e.status === "ongoing") ??
        lecturerExams[0]) ?? null;

  if (!targetExam) {
    return NextResponse.json({
      exams: lecturerExams.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        status: String(e.status),
        course_name:
          coursesList.find((c) => c.id === e.course_id)?.course_name ?? "",
      })),
      selectedExam: null,
      summary: {
        total_enrolled: 0,
        in_progress: 0,
        submitted: 0,
        not_started: 0,
        needs_review: 0,
        total_activities: 0,
        average_progress: 0,
      },
      students: [],
      recent_alerts: [],
      server_time: new Date().toISOString(),
    });
  }

  const targetExamId = String(targetExam.id);
  const targetCourseId = String(targetExam.course_id);
  const course = coursesList.find((c) => c.id === targetCourseId);

  const [
    { data: questionsData },
    { data: membersData },
    { data: sessionsData },
    { data: notificationsData },
  ] = await Promise.all([
    supabase.from("questions").select("id").eq("exam_id", targetExamId),
    supabase
      .from("course_members")
      .select("student_id")
      .eq("course_id", targetCourseId)
      .eq("enrollment_status", "active"),
    supabase.from("exam_sessions").select("*").eq("exam_id", targetExamId),
    supabase
      .from("student_notifications")
      .select("*")
      .eq("exam_id", targetExamId)
      .order("created_at", { ascending: false }),
  ]);

  const questions = questionsData ?? [];
  const members = membersData ?? [];
  const sessionsList = sessionsData ?? [];
  const notificationsList = notificationsData ?? [];

  const studentIds = members.map((m) => m.student_id);
  const sessionIds = sessionsList.map((s) => String(s.id));

  let studentsUsers: Array<{
    id: string;
    full_name: string;
    email: string;
    student_number: string | null;
  }> = [];
  if (studentIds.length > 0) {
    const { data: usersData } = await supabase
      .from("users")
      .select("id, full_name, email, student_number")
      .in("id", studentIds);
    studentsUsers = usersData ?? [];
  }

  let answersList: Array<{
    session_id: string;
    answer_text: string;
    last_saved_at: string;
  }> = [];
  let activitiesList: Array<Record<string, unknown>> = [];

  if (sessionIds.length > 0) {
    const [{ data: answersData }, { data: activitiesData }] = await Promise.all([
      supabase
        .from("answers")
        .select("session_id, answer_text, last_saved_at")
        .in("session_id", sessionIds),
      supabase
        .from("activity_logs")
        .select("*")
        .in("session_id", sessionIds)
        .order("occurred_at", { ascending: false }),
    ]);
    answersList = answersData ?? [];
    activitiesList = activitiesData ?? [];
  }

  const totalQuestions = Math.max(1, questions.length);
  const now = Date.now();
  let inProgress = 0;
  let submitted = 0;
  let notStarted = 0;
  let needsReview = 0;
  let totalActivities = 0;
  let progressSum = 0;

  const students = members.map((member) => {
    const student = studentsUsers.find((u) => u.id === member.student_id);
    const session = sessionsList.find(
      (s) => s.student_id === member.student_id
    );
    const studentNotifications = notificationsList.filter(
      (n) => n.student_id === member.student_id
    );

    if (!session) {
      notStarted += 1;
      return {
        student_id: member.student_id,
        full_name: student?.full_name ?? "Mahasiswa",
        email: student?.email ?? "",
        student_number: student?.student_number ?? "-",
        session_id: null,
        status: "not_started" as const,
        progress: 0,
        answered_count: 0,
        total_questions: questions.length,
        current_question_order: 0,
        started_at: null,
        expires_at: null,
        submitted_at: null,
        last_active_at: null,
        last_saved_at: null,
        remaining_seconds: Number(targetExam.duration_minutes ?? 60) * 60,
        activity_count: 0,
        high_severity_count: 0,
        activities: [],
        notifications: studentNotifications,
      };
    }

    const sessionId = String(session.id);
    const sessionAnswers = answersList.filter(
      (a) => a.session_id === sessionId
    );
    const answeredCount = sessionAnswers.filter(
      (a) => stripHtml(a.answer_text).length > 0
    ).length;
    const progress =
      session.status === "submitted" || session.status === "time_expired"
        ? 100
        : Math.round((answeredCount / totalQuestions) * 100);
    progressSum += progress;

    const activities = activitiesList.filter(
      (l) => l.session_id === sessionId
    );
    const highSeverityCount = activities.filter(
      (a) => a.severity === "high"
    ).length;
    totalActivities += activities.length;

    if (activities.length > 0) {
      needsReview += 1;
    }

    let computedStatus = String(session.status);
    if (computedStatus === "submitted" || computedStatus === "time_expired") {
      submitted += 1;
    } else {
      inProgress += 1;
      const idleMs = now - new Date(String(session.last_active_at)).getTime();
      if (idleMs > 90_000 && computedStatus === "active") {
        computedStatus = "inactive";
      }
    }

    const lastSaved =
      sessionAnswers
        .map((a) => a.last_saved_at)
        .sort()
        .at(-1) ?? null;

    const remainingSeconds =
      computedStatus === "submitted" || computedStatus === "time_expired"
        ? 0
        : Math.max(
            0,
            Math.floor(
              (new Date(String(session.expires_at)).getTime() - now) / 1000
            )
          );

    return {
      student_id: member.student_id,
      full_name: student?.full_name ?? "Mahasiswa",
      email: student?.email ?? "",
      student_number: student?.student_number ?? "-",
      session_id: sessionId,
      status: computedStatus,
      progress,
      answered_count: answeredCount,
      total_questions: questions.length,
      current_question_order: Number(session.current_question_order ?? 1),
      started_at: session.started_at,
      expires_at: session.expires_at,
      submitted_at: session.submitted_at,
      last_active_at: session.last_active_at,
      last_saved_at: lastSaved,
      remaining_seconds: remainingSeconds,
      activity_count: activities.length,
      high_severity_count: highSeverityCount,
      activities,
      notifications: studentNotifications,
    };
  });

  const recentAlerts = students
    .flatMap((s) =>
      s.activities.map((a) => ({
        ...a,
        student_name: s.full_name,
        student_number: s.student_number,
      }))
    )
    .sort(
      (a, b) =>
        new Date(String((b as Record<string, unknown>).occurred_at)).getTime() -
        new Date(String((a as Record<string, unknown>).occurred_at)).getTime()
    )
    .slice(0, 15);

  return NextResponse.json({
    exams: lecturerExams.map((e) => ({
      id: String(e.id),
      title: String(e.title),
      status: String(e.status),
      course_name:
        coursesList.find((c) => c.id === e.course_id)?.course_name ?? "",
    })),
    selectedExam: {
      id: targetExamId,
      title: String(targetExam.title),
      status: String(targetExam.status),
      duration_minutes: Number(targetExam.duration_minutes ?? 60),
      course_name: course?.course_name ?? "",
      course_code: course?.course_code ?? "",
    },
    summary: {
      total_enrolled: members.length,
      in_progress: inProgress,
      submitted,
      not_started: notStarted,
      needs_review: needsReview,
      total_activities: totalActivities,
      average_progress:
        members.length > 0 ? Math.round(progressSum / members.length) : 0,
    },
    students,
    recent_alerts: recentAlerts,
    server_time: new Date().toISOString(),
  });
}
