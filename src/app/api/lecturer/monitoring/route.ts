import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { isMissingAvatarColumnError, requireRole } from "@/lib/auth";
import { recordApiMetric } from "@/lib/logger";
import { createSupabaseAdminClient, isUuid } from "@/lib/supabase/server";
import { stripHtml } from "@/lib/utils";

interface MonitoredStudentProfile {
  id: string;
  full_name: string;
  email: string;
  student_number: string | null;
  avatar_url: string | null;
}

async function fetchMonitoredStudentProfiles(
  supabase: SupabaseClient,
  studentIds: string[]
): Promise<MonitoredStudentProfile[]> {
  if (studentIds.length === 0) return [];

  const { data, error } = await supabase
    .from("users")
    .select("id, full_name, email, student_number, avatar_url")
    .in("id", studentIds);

  if (!error && data) {
    return data.map((row) => ({
      id: String(row.id),
      full_name: String(row.full_name ?? "Mahasiswa"),
      email: String(row.email ?? ""),
      student_number:
        typeof row.student_number === "string" ? row.student_number : null,
      avatar_url:
        typeof row.avatar_url === "string" && row.avatar_url.trim()
          ? row.avatar_url.trim()
          : null,
    }));
  }

  if (error && !isMissingAvatarColumnError(error)) {
    return [];
  }

  const { data: legacyData } = await supabase
    .from("users")
    .select("id, full_name, email, student_number")
    .in("id", studentIds);

  const avatarById = new Map<string, string | null>();
  const adminClient = createSupabaseAdminClient();
  if (adminClient) {
    const needed = new Set(studentIds);
    for (let page = 1; page <= 5 && avatarById.size < needed.size; page += 1) {
      const { data: listData, error: listErr } =
        await adminClient.auth.admin.listUsers({
          page,
          perPage: 1000,
        });
      if (listErr || !listData?.users?.length) break;
      for (const authUser of listData.users) {
        if (!needed.has(authUser.id)) continue;
        const rawAvatar = authUser.user_metadata?.avatar_url;
        avatarById.set(
          authUser.id,
          typeof rawAvatar === "string" && rawAvatar.trim()
            ? rawAvatar.trim()
            : null
        );
      }
      if (listData.users.length < 1000) break;
    }
  }

  return (legacyData ?? []).map((row) => ({
    id: String(row.id),
    full_name: String(row.full_name ?? "Mahasiswa"),
    email: String(row.email ?? ""),
    student_number:
      typeof row.student_number === "string" ? row.student_number : null,
    avatar_url: avatarById.get(String(row.id)) ?? null,
  }));
}

function getMonitoringStatusRank(status: string): number {
  const normalized = status.toLowerCase();
  if (normalized === "submitted" || normalized === "time_expired") return 0;
  if (normalized === "active" || normalized === "in_progress") return 1;
  if (normalized === "inactive") return 2;
  return 3;
}

function getTimeMs(iso: unknown): number {
  if (typeof iso !== "string" || !iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await requireRole("lecturer");
  if (!auth) {
    recordApiMetric("/api/lecturer/monitoring", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const selectedExamId = searchParams.get("examId");
  const searchQuery = (searchParams.get("search") ?? "").trim().toLowerCase();
  const statusFilter = (searchParams.get("status") ?? "").trim().toLowerCase();
  const pageParam = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const limitParam = Number.parseInt(searchParams.get("limit") ?? "50", 10);
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? pageParam : 1;
  const limit =
    Number.isFinite(limitParam) && limitParam >= 1
      ? Math.min(100, limitParam)
      : 50;

  const { supabase, user } = auth;

  const { data: lecturerCourses } = await supabase
    .from("courses")
    .select("id, course_name, course_code")
    .eq("lecturer_id", user.id);

  const coursesList = lecturerCourses ?? [];
  const courseIds = coursesList.map((c) => c.id);
  const courseMap = new Map(coursesList.map((c) => [c.id, c]));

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
    recordApiMetric("/api/lecturer/monitoring", performance.now() - startedAt, true);
    return NextResponse.json({
      exams: lecturerExams.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        status: String(e.status),
        course_name:
          courseMap.get(String(e.course_id))?.course_name ?? "",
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
      pagination: { page, limit, total: 0, total_pages: 1 },
      recent_alerts: [],
      server_time: new Date().toISOString(),
    });
  }

  const targetExamId = String(targetExam.id);
  const targetCourseId = String(targetExam.course_id);
  const course = courseMap.get(targetCourseId);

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
    supabase
      .from("exam_sessions")
      .select(
        "id, student_id, status, current_question_order, started_at, expires_at, submitted_at, last_active_at"
      )
      .eq("exam_id", targetExamId),
    supabase
      .from("student_notifications")
      .select(
        "id, exam_id, student_id, sender_id, sender_name, message, created_at, read_at"
      )
      .eq("exam_id", targetExamId)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const questions = questionsData ?? [];
  const members = membersData ?? [];
  const sessionsList = sessionsData ?? [];
  const notificationsList = notificationsData ?? [];

  const studentIds = members.map((m) => m.student_id);
  const sessionIds = sessionsList.map((s) => String(s.id));

  const [studentProfiles, answersRes, activitiesRes] = await Promise.all([
    fetchMonitoredStudentProfiles(supabase, studentIds),
    sessionIds.length > 0
      ? supabase
          .from("answers")
          .select("session_id, answer_text, last_saved_at")
          .in("session_id", sessionIds)
      : Promise.resolve({
          data: [] as Array<{
            session_id: string;
            answer_text: string;
            last_saved_at: string;
          }>,
        }),
    sessionIds.length > 0
      ? supabase
          .from("activity_logs")
          .select(
            "id, session_id, activity_type, activity_details, occurred_at, severity"
          )
          .in("session_id", sessionIds)
          .order("occurred_at", { ascending: false })
          .limit(500)
      : Promise.resolve({
          data: [] as Array<Record<string, unknown>>,
        }),
  ]);

  // Build O(1) lookup maps to eliminate O(N^2) scans
  const usersMap = new Map(studentProfiles.map((u) => [u.id, u]));
  const sessionsMap = new Map(
    sessionsList.map((s) => [String(s.student_id), s])
  );

  const notificationsByStudent = new Map<
    string,
    typeof notificationsList
  >();
  for (const notif of notificationsList) {
    const arr = notificationsByStudent.get(notif.student_id) ?? [];
    arr.push(notif);
    notificationsByStudent.set(notif.student_id, arr);
  }

  const answerStatsBySession = new Map<
    string,
    { answeredCount: number; lastSavedAt: string | null }
  >();
  for (const ans of answersRes.data ?? []) {
    const stat = answerStatsBySession.get(ans.session_id) ?? {
      answeredCount: 0,
      lastSavedAt: null,
    };
    if (stripHtml(ans.answer_text).length > 0) {
      stat.answeredCount += 1;
    }
    if (!stat.lastSavedAt || ans.last_saved_at > stat.lastSavedAt) {
      stat.lastSavedAt = ans.last_saved_at;
    }
    answerStatsBySession.set(ans.session_id, stat);
  }

  const activitiesBySession = new Map<
    string,
    { total: number; highSeverity: number; items: Array<Record<string, unknown>> }
  >();
  for (const act of activitiesRes.data ?? []) {
    const sid = String(act.session_id);
    const bucket = activitiesBySession.get(sid) ?? {
      total: 0,
      highSeverity: 0,
      items: [],
    };
    bucket.total += 1;
    if (act.severity === "high") bucket.highSeverity += 1;
    if (bucket.items.length < 30) {
      bucket.items.push(act);
    }
    activitiesBySession.set(sid, bucket);
  }

  const totalQuestions = Math.max(1, questions.length);
  const now = Date.now();
  let inProgress = 0;
  let submitted = 0;
  let notStarted = 0;
  let needsReview = 0;
  let totalActivities = 0;
  let progressSum = 0;

  const allStudents = members.map((member) => {
    const student = usersMap.get(member.student_id);
    const session = sessionsMap.get(member.student_id);
    const studentNotifications =
      notificationsByStudent.get(member.student_id) ?? [];

    if (!session) {
      notStarted += 1;
      return {
        student_id: member.student_id,
        full_name: student?.full_name ?? "Mahasiswa",
        email: student?.email ?? "",
        student_number: student?.student_number ?? "-",
        avatar_url: student?.avatar_url ?? null,
        session_id: null,
        status: "not_started" as const,
        connection_status: "offline" as const,
        autosave_status: "not_saved" as const,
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
        activities: [] as Array<Record<string, unknown>>,
        notifications: studentNotifications,
      };
    }

    const sessionId = String(session.id);
    const ansStat = answerStatsBySession.get(sessionId);
    const answeredCount = ansStat?.answeredCount ?? 0;
    const progress =
      session.status === "submitted" || session.status === "time_expired"
        ? 100
        : Math.round((answeredCount / totalQuestions) * 100);
    progressSum += progress;

    const actBucket = activitiesBySession.get(sessionId);
    const actCount = actBucket?.total ?? 0;
    const highSeverityCount = actBucket?.highSeverity ?? 0;
    const activities = actBucket?.items ?? [];
    totalActivities += actCount;

    if (actCount > 0) {
      needsReview += 1;
    }

    let computedStatus = String(session.status);
    let connectionStatus: "online" | "inactive" | "offline" | "submitted" =
      "online";
    if (computedStatus === "submitted" || computedStatus === "time_expired") {
      submitted += 1;
      connectionStatus = "submitted";
    } else {
      inProgress += 1;
      const idleMs = now - new Date(String(session.last_active_at)).getTime();
      if (
        idleMs > 90_000 &&
        (computedStatus === "active" || computedStatus === "in_progress")
      ) {
        computedStatus = "inactive";
        connectionStatus = "inactive";
      } else if (computedStatus === "inactive") {
        connectionStatus = "inactive";
      }
    }

    const lastSaved = ansStat?.lastSavedAt ?? null;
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
      avatar_url: student?.avatar_url ?? null,
      session_id: sessionId,
      status: computedStatus,
      connection_status: connectionStatus,
      autosave_status: lastSaved ? ("saved" as const) : ("not_saved" as const),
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
      activity_count: actCount,
      high_severity_count: highSeverityCount,
      activities,
      notifications: studentNotifications,
    };
  });

  const studentBySessionId = new Map(
    allStudents
      .filter((s) => Boolean(s.session_id))
      .map((s) => [String(s.session_id), s])
  );

  const recentAlerts = (activitiesRes.data ?? []).slice(0, 15).map((a) => {
    const owner = studentBySessionId.get(String(a.session_id));
    return {
      ...a,
      student_name: owner?.full_name ?? "Mahasiswa",
      student_number: owner?.student_number ?? "-",
    };
  });

  const filteredStudents = allStudents.filter((s) => {
    if (statusFilter && s.status.toLowerCase() !== statusFilter) {
      return false;
    }
    if (searchQuery) {
      return (
        s.full_name.toLowerCase().includes(searchQuery) ||
        s.student_number.toLowerCase().includes(searchQuery)
      );
    }
    return true;
  });

  filteredStudents.sort((a, b) => {
    const rankDiff =
      getMonitoringStatusRank(a.status) - getMonitoringStatusRank(b.status);
    if (rankDiff !== 0) return rankDiff;

    const rank = getMonitoringStatusRank(a.status);
    if (rank === 0) {
      const submittedDiff = getTimeMs(b.submitted_at) - getTimeMs(a.submitted_at);
      if (submittedDiff !== 0) return submittedDiff;
    } else if (rank === 1 || rank === 2) {
      const activeDiff =
        getTimeMs(b.last_active_at) - getTimeMs(a.last_active_at);
      if (activeDiff !== 0) return activeDiff;
    }

    return a.full_name.localeCompare(b.full_name, "id", {
      sensitivity: "base",
    });
  });

  const totalFiltered = filteredStudents.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * limit;
  const pagedStudents = filteredStudents.slice(startIdx, startIdx + limit);

  recordApiMetric("/api/lecturer/monitoring", performance.now() - startedAt, true);
  return NextResponse.json({
    exams: lecturerExams.map((e) => ({
      id: String(e.id),
      title: String(e.title),
      status: String(e.status),
      course_name:
        courseMap.get(String(e.course_id))?.course_name ?? "",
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
    students: pagedStudents,
    pagination: {
      page: safePage,
      limit,
      total: totalFiltered,
      total_pages: totalPages,
    },
    recent_alerts: recentAlerts,
    server_time: new Date().toISOString(),
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
