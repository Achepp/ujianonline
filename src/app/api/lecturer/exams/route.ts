import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import {
  insertAuditLog,
  isUuid,
  STANDARD_EXAM_DURATION_MINUTES,
} from "@/lib/supabase/server";

const createExamSchema = z.object({
  course_id: z.string().min(1, "Pilih mata kuliah terlebih dahulu."),
  title: z.string().min(3, "Judul ujian minimal 3 karakter."),
  description: z.string().optional().default(""),
  instructions: z.string().optional().default(""),
  duration_minutes: z.number().int().min(5).max(360).default(60),
  start_time: z.string().min(1),
  end_time: z.string().min(1),
  status: z
    .enum([
      "draft",
      "scheduled",
      "published",
      "ongoing",
      "completed",
      "archived",
    ])
    .default("draft"),
  monitoring_config: z
    .object({
      detectCopyPaste: z.boolean().default(true),
      detectTabSwitch: z.boolean().default(true),
      requireFullscreen: z.boolean().default(true),
    })
    .optional(),
});

export async function GET() {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  const { supabase, user } = auth;
  const { data: lecturerCourses, error: cErr } = await supabase
    .from("courses")
    .select("*")
    .eq("lecturer_id", user.id)
    .order("created_at", { ascending: false });

  if (cErr) {
    return NextResponse.json(
      { error: "Gagal memuat mata kuliah dosen." },
      { status: 500 }
    );
  }

  const coursesList = lecturerCourses ?? [];
  const courseIds = coursesList.map((c) => c.id);

  let examsList: Array<Record<string, unknown>> = [];
  let membersList: Array<{ course_id: string; enrollment_status: string }> = [];

  if (courseIds.length > 0) {
    const [{ data: examsData }, { data: membersData }] = await Promise.all([
      supabase
        .from("exams")
        .select("*")
        .in("course_id", courseIds)
        .order("created_at", { ascending: false }),
      supabase
        .from("course_members")
        .select("course_id, enrollment_status")
        .in("course_id", courseIds)
        .eq("enrollment_status", "active"),
    ]);
    examsList = examsData ?? [];
    membersList = membersData ?? [];
  }

  const examIds = examsList.map((e) => String(e.id));
  let questionsList: Array<{ id: string; exam_id: string }> = [];
  let sessionsList: Array<{ exam_id: string; status: string }> = [];

  if (examIds.length > 0) {
    const [{ data: questionsData }, { data: sessionsData }] = await Promise.all([
      supabase.from("questions").select("id, exam_id").in("exam_id", examIds),
      supabase
        .from("exam_sessions")
        .select("exam_id, status")
        .in("exam_id", examIds),
    ]);
    questionsList = questionsData ?? [];
    sessionsList = sessionsData ?? [];
  }

  const courseMap = new Map(coursesList.map((c) => [c.id, c]));

  const exams = examsList.map((e) => {
    const examId = String(e.id);
    const courseId = String(e.course_id);
    const course = courseMap.get(courseId);
    const questionCount = questionsList.filter(
      (q) => q.exam_id === examId
    ).length;
    const examSessions = sessionsList.filter((s) => s.exam_id === examId);
    const enrolledCount = membersList.filter(
      (m) => m.course_id === courseId
    ).length;
    const activeSessions = examSessions.filter(
      (s) =>
        s.status === "active" ||
        s.status === "in_progress" ||
        s.status === "inactive"
    ).length;
    const submittedSessions = examSessions.filter(
      (s) => s.status === "submitted" || s.status === "time_expired"
    ).length;

    return {
      ...e,
      duration_minutes: Number(
        e.duration_minutes ?? STANDARD_EXAM_DURATION_MINUTES
      ),
      course_name: course?.course_name ?? "",
      course_code: course?.course_code ?? "",
      question_count: questionCount,
      enrolled_count: enrolledCount,
      active_sessions: activeSessions,
      submitted_sessions: submittedSessions,
    };
  });

  return NextResponse.json({
    lecturer: user,
    courses: coursesList.map((c) => ({
      ...c,
      enrolled_count: membersList.filter((m) => m.course_id === c.id).length,
      exam_count: examsList.filter((e) => e.course_id === c.id).length,
    })),
    exams,
  });
}

export async function POST(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const parsed = createExamSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Data ujian tidak valid." },
        { status: 400 }
      );
    }

    if (!isUuid(parsed.data.course_id)) {
      return NextResponse.json(
        { error: "Mata kuliah tidak ditemukan atau bukan milik Anda." },
        { status: 404 }
      );
    }

    const { supabase, user } = auth;
    const { data: course } = await supabase
      .from("courses")
      .select("id")
      .eq("id", parsed.data.course_id)
      .eq("lecturer_id", user.id)
      .maybeSingle();

    if (!course) {
      return NextResponse.json(
        { error: "Mata kuliah tidak ditemukan atau bukan milik Anda." },
        { status: 404 }
      );
    }

    const { data: exam, error } = await supabase
      .from("exams")
      .insert({
        course_id: parsed.data.course_id,
        title: parsed.data.title.trim(),
        description: parsed.data.description.trim(),
        instructions:
          parsed.data.instructions.trim() ||
          "1. Kerjakan setiap soal esai secara mandiri.\n2. Jawaban tersimpan otomatis setiap beberapa detik.\n3. Aktivitas browser selama ujian dicatat oleh sistem.",
        duration_minutes: STANDARD_EXAM_DURATION_MINUTES,
        start_time: new Date(parsed.data.start_time).toISOString(),
        end_time: new Date(parsed.data.end_time).toISOString(),
        status: parsed.data.status,
        monitoring_config: parsed.data.monitoring_config ?? {
          detectCopyPaste: true,
          detectTabSwitch: true,
          requireFullscreen: true,
        },
      })
      .select("*")
      .single();

    if (error || !exam) {
      return NextResponse.json(
        { error: "Gagal membuat ujian." },
        { status: 500 }
      );
    }

    await insertAuditLog(supabase, {
      user_id: user.id,
      action: "exam_created",
      entity_type: "exam",
      entity_id: exam.id,
      metadata: { title: exam.title, status: exam.status },
    });

    return NextResponse.json({ exam }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Gagal membuat ujian." },
      { status: 500 }
    );
  }
}
