import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { insertAuditLog, isUuid } from "@/lib/supabase/server";
import { runRubricGrading } from "@/lib/ai-grader";
import type { Answer, Question, Rubric } from "@/types/database";

const runGradeSchema = z.object({
  session_id: z.string().optional(),
  exam_id: z.string().optional(),
});

const patchGradeSchema = z.object({
  grade_id: z.string().min(1),
  total_score: z.number().min(0).max(100),
  ai_feedback: z.string(),
  grading_status: z.enum(["ai_graded", "needs_review", "approved"]),
  details: z
    .array(
      z.object({
        id: z.string(),
        score: z.number().min(0),
        feedback: z.string(),
      })
    )
    .optional(),
});

export async function GET(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const examIdFilter = searchParams.get("examId");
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
      .select("id, course_id, title, created_at")
      .in("course_id", courseIds)
      .order("created_at", { ascending: false });
    lecturerExams = examsData ?? [];
  }

  const examIds = lecturerExams.map((e) => String(e.id));
  if (examIdFilter && (!isUuid(examIdFilter) || !examIds.includes(examIdFilter))) {
    return NextResponse.json({
      exams: lecturerExams.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        course_name:
          coursesList.find((c) => c.id === e.course_id)?.course_name ?? "",
      })),
      submissions: [],
    });
  }

  const targetExamIds = examIdFilter ? [examIdFilter] : examIds;
  let sessionsList: Array<Record<string, unknown>> = [];
  if (targetExamIds.length > 0) {
    const { data: sessionsData } = await supabase
      .from("exam_sessions")
      .select("*")
      .in("exam_id", targetExamIds)
      .in("status", ["submitted", "time_expired"])
      .order("submitted_at", { ascending: false });
    sessionsList = sessionsData ?? [];
  }

  const sessionIds = sessionsList.map((s) => String(s.id));
  const studentIds = Array.from(
    new Set(sessionsList.map((s) => String(s.student_id)))
  );
  const usedExamIds = Array.from(
    new Set(sessionsList.map((s) => String(s.exam_id)))
  );

  const [usersRes, questionsRes] = await Promise.all([
    studentIds.length > 0
      ? supabase
          .from("users")
          .select("id, full_name, student_number")
          .in("id", studentIds)
      : Promise.resolve({
          data: [] as Array<{
            id: string;
            full_name: string;
            student_number: string | null;
          }>,
        }),
    usedExamIds.length > 0
      ? supabase
          .from("questions")
          .select("id, exam_id, question_text, question_type, question_order, weight")
          .in("exam_id", usedExamIds)
          .order("question_order", { ascending: true })
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  const studentsList = usersRes.data ?? [];
  const questionsList: Question[] = (questionsRes.data ?? []).map((q) => ({
    id: String(q.id),
    exam_id: String(q.exam_id),
    question_text: String(q.question_text),
    question_type: "essay",
    question_order: Number(q.question_order),
    weight: Number(q.weight),
  }));

  const questionIds = questionsList.map((q) => q.id);

  const [rubricsRes, answersRes, gradesRes, activitiesRes] = await Promise.all([
    questionIds.length > 0
      ? supabase.from("rubrics").select("*").in("question_id", questionIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    sessionIds.length > 0
      ? supabase.from("answers").select("*").in("session_id", sessionIds)
      : Promise.resolve({ data: [] as Answer[] }),
    sessionIds.length > 0
      ? supabase.from("grades").select("*").in("session_id", sessionIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    sessionIds.length > 0
      ? supabase
          .from("activity_logs")
          .select("session_id")
          .in("session_id", sessionIds)
      : Promise.resolve({ data: [] as Array<{ session_id: string }> }),
  ]);

  const rubricsList: Rubric[] = (rubricsRes.data ?? []).map((r) => ({
    id: String(r.id),
    question_id: String(r.question_id),
    criterion_name: String(r.criterion_name),
    description: String(r.description ?? ""),
    max_score: Number(r.max_score),
    evaluation_guidelines: String(r.evaluation_guidelines ?? ""),
  }));
  const answersList: Answer[] = answersRes.data ?? [];
  const gradesList: Array<Record<string, unknown>> = gradesRes.data ?? [];
  const activitiesList: Array<{ session_id: string }> = activitiesRes.data ?? [];

  const gradeIds = gradesList.map((g) => String(g.id));
  let gradeDetailsList: Array<Record<string, unknown>> = [];
  if (gradeIds.length > 0) {
    const { data: gdData } = await supabase
      .from("grade_details")
      .select("*")
      .in("grade_id", gradeIds);
    gradeDetailsList = gdData ?? [];
  }

  // O(1) lookup maps
  const examMap = new Map(lecturerExams.map((e) => [String(e.id), e]));
  const courseMap = new Map(coursesList.map((c) => [c.id, c]));
  const studentMap = new Map(studentsList.map((u) => [u.id, u]));
  const questionsByExam = new Map<string, Question[]>();
  for (const q of questionsList) {
    const arr = questionsByExam.get(q.exam_id) ?? [];
    arr.push(q);
    questionsByExam.set(q.exam_id, arr);
  }
  const rubricsByQuestion = new Map<string, Rubric[]>();
  for (const r of rubricsList) {
    const arr = rubricsByQuestion.get(r.question_id) ?? [];
    arr.push(r);
    rubricsByQuestion.set(r.question_id, arr);
  }
  const answersBySession = new Map<string, Map<string, Answer>>();
  for (const a of answersList) {
    let qMap = answersBySession.get(a.session_id);
    if (!qMap) {
      qMap = new Map();
      answersBySession.set(a.session_id, qMap);
    }
    qMap.set(a.question_id, a);
  }
  const gradeBySession = new Map(
    gradesList.map((g) => [String(g.session_id), g])
  );
  const detailsByGrade = new Map<string, Array<Record<string, unknown>>>();
  for (const d of gradeDetailsList) {
    const gid = String(d.grade_id);
    const arr = detailsByGrade.get(gid) ?? [];
    arr.push(d);
    detailsByGrade.set(gid, arr);
  }
  const activityCountBySession = new Map<string, number>();
  for (const l of activitiesList) {
    activityCountBySession.set(
      l.session_id,
      (activityCountBySession.get(l.session_id) ?? 0) + 1
    );
  }

  const submissions = sessionsList.map((session) => {
    const sessionId = String(session.id);
    const examId = String(session.exam_id);
    const studentId = String(session.student_id);
    const exam = examMap.get(examId);
    const course = exam ? courseMap.get(String(exam.course_id)) : undefined;
    const student = studentMap.get(studentId);
    const questions = questionsByExam.get(examId) ?? [];
    const answersMapForSession = answersBySession.get(sessionId);
    const rawGrade = gradeBySession.get(sessionId) ?? null;
    const grade = rawGrade
      ? {
          id: String(rawGrade.id),
          session_id: String(rawGrade.session_id),
          total_score: Number(rawGrade.total_score ?? 0),
          grading_status: String(rawGrade.grading_status),
          ai_feedback: String(rawGrade.ai_feedback ?? ""),
          confidence: Number(rawGrade.confidence ?? 0),
          reviewed_by: (rawGrade.reviewed_by as string | null) ?? null,
          approved_at: (rawGrade.approved_at as string | null) ?? null,
        }
      : null;

    const details = grade ? detailsByGrade.get(grade.id) ?? [] : [];
    const detailMap = new Map(
      details.map((d) => [`${String(d.question_id)}:${String(d.rubric_id)}`, d])
    );

    return {
      session_id: sessionId,
      exam_id: examId,
      exam_title: String(exam?.title ?? ""),
      course_name: course?.course_name ?? "",
      course_code: course?.course_code ?? "",
      student_id: studentId,
      student_name: student?.full_name ?? "Mahasiswa",
      student_number: student?.student_number ?? "-",
      submitted_at: (session.submitted_at as string | null) ?? null,
      activity_count: activityCountBySession.get(sessionId) ?? 0,
      grade,
      items: questions.map((q) => {
        const rubrics = rubricsByQuestion.get(q.id) ?? [];
        const ans = answersMapForSession?.get(q.id);
        return {
          question: q,
          answer_text: ans?.answer_text ?? "",
          rubrics: rubrics.map((r) => {
            const detail = detailMap.get(`${q.id}:${r.id}`);
            return {
              ...r,
              detail_id: detail ? String(detail.id) : null,
              score: detail ? Number(detail.score ?? 0) : 0,
              feedback: detail ? String(detail.feedback ?? "") : "",
            };
          }),
        };
      }),
    };
  });

  return NextResponse.json({
    exams: lecturerExams.map((e) => ({
      id: String(e.id),
      title: String(e.title),
      course_name:
        courseMap.get(String(e.course_id))?.course_name ?? "",
    })),
    submissions,
  });
}

export async function POST(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const parsed = runGradeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parameter penilaian tidak valid." },
        { status: 400 }
      );
    }

    const { supabase, user } = auth;
    const { data: lecturerCourses } = await supabase
      .from("courses")
      .select("id")
      .eq("lecturer_id", user.id);
    const courseIds = (lecturerCourses ?? []).map((c) => c.id);

    let allowedExamIds: string[] = [];
    if (courseIds.length > 0) {
      const { data: allowedExams } = await supabase
        .from("exams")
        .select("id")
        .in("course_id", courseIds);
      allowedExamIds = (allowedExams ?? []).map((e) => e.id);
    }

    if (allowedExamIds.length === 0) {
      return NextResponse.json(
        { error: "Tidak ada sesi ujian yang siap dinilai." },
        { status: 404 }
      );
    }

    let targetSessions: Array<{ id: string; exam_id: string }> = [];

    if (parsed.data.session_id) {
      if (isUuid(parsed.data.session_id)) {
        const { data } = await supabase
          .from("exam_sessions")
          .select("id, exam_id")
          .eq("id", parsed.data.session_id)
          .in("exam_id", allowedExamIds);
        targetSessions = data ?? [];
      }
    } else if (parsed.data.exam_id) {
      if (
        isUuid(parsed.data.exam_id) &&
        allowedExamIds.includes(parsed.data.exam_id)
      ) {
        const { data } = await supabase
          .from("exam_sessions")
          .select("id, exam_id")
          .eq("exam_id", parsed.data.exam_id)
          .in("status", ["submitted", "time_expired"]);
        targetSessions = data ?? [];
      }
    }

    if (targetSessions.length === 0) {
      return NextResponse.json(
        { error: "Tidak ada sesi ujian yang siap dinilai." },
        { status: 404 }
      );
    }

    const gradedResults: Array<{
      session_id: string;
      total_score: number;
      provider: string;
    }> = [];

    for (const targetSession of targetSessions) {
      const { data: qData } = await supabase
        .from("questions")
        .select("*")
        .eq("exam_id", targetSession.exam_id)
        .order("question_order", { ascending: true });

      const questions: Question[] = (qData ?? []).map((q) => ({
        ...q,
        weight: Number(q.weight),
      }));
      const questionIds = questions.map((q) => q.id);

      let rubrics: Rubric[] = [];
      if (questionIds.length > 0) {
        const { data: rData } = await supabase
          .from("rubrics")
          .select("*")
          .in("question_id", questionIds);
        rubrics = (rData ?? []).map((r) => ({
          ...r,
          max_score: Number(r.max_score),
        }));
      }

      const { data: aData } = await supabase
        .from("answers")
        .select("*")
        .eq("session_id", targetSession.id);
      const answers: Answer[] = aData ?? [];

      const evaluated = await runRubricGrading({
        questions,
        rubrics,
        answers,
      });

      const { data: gradeRow, error: gErr } = await supabase
        .from("grades")
        .upsert(
          {
            session_id: targetSession.id,
            total_score: evaluated.total_score,
            grading_status: "ai_graded",
            ai_feedback: evaluated.ai_feedback,
            confidence: evaluated.confidence,
          },
          { onConflict: "session_id" }
        )
        .select("id")
        .single();

      if (gErr || !gradeRow) {
        return NextResponse.json(
          { error: "Gagal menyimpan hasil penilaian AI." },
          { status: 500 }
        );
      }

      await supabase.from("grade_details").delete().eq("grade_id", gradeRow.id);

      const validQuestionIds = new Set(questions.map((q) => q.id));
      const validRubricIds = new Set(rubrics.map((r) => r.id));

      const detailRows = evaluated.details
        .filter(
          (item) =>
            validQuestionIds.has(item.question_id) &&
            validRubricIds.has(item.rubric_id)
        )
        .map((item) => ({
          grade_id: gradeRow.id,
          question_id: item.question_id,
          rubric_id: item.rubric_id,
          score: Number(item.score),
          feedback: item.feedback,
        }));

      if (detailRows.length > 0) {
        await supabase.from("grade_details").insert(detailRows);
      }

      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "ai_grading_executed",
        entity_type: "grade",
        entity_id: gradeRow.id,
        metadata: {
          session_id: targetSession.id,
          total_score: evaluated.total_score,
          provider: evaluated.provider,
        },
      });

      gradedResults.push({
        session_id: targetSession.id,
        total_score: evaluated.total_score,
        provider: evaluated.provider,
      });
    }

    return NextResponse.json({ ok: true, graded: gradedResults });
  } catch {
    return NextResponse.json(
      { error: "Terjadi kesalahan saat menjalankan penilaian otomatis." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const parsed = patchGradeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Data revisi nilai tidak valid." },
        { status: 400 }
      );
    }

    if (!isUuid(parsed.data.grade_id)) {
      return NextResponse.json(
        { error: "Data nilai tidak ditemukan." },
        { status: 404 }
      );
    }

    const { supabase, user } = auth;
    const { data: grade } = await supabase
      .from("grades")
      .select("*")
      .eq("id", parsed.data.grade_id)
      .maybeSingle();

    if (!grade) {
      return NextResponse.json(
        { error: "Data nilai tidak ditemukan." },
        { status: 404 }
      );
    }

    const { data: examSession } = await supabase
      .from("exam_sessions")
      .select("exam_id")
      .eq("id", grade.session_id)
      .maybeSingle();

    const { data: exam } = examSession
      ? await supabase
          .from("exams")
          .select("course_id")
          .eq("id", examSession.exam_id)
          .maybeSingle()
      : { data: null };

    const { data: course } = exam
      ? await supabase
          .from("courses")
          .select("id")
          .eq("id", exam.course_id)
          .eq("lecturer_id", user.id)
          .maybeSingle()
      : { data: null };

    if (!course) {
      return NextResponse.json(
        { error: "Anda tidak berwenang mengubah nilai ini." },
        { status: 403 }
      );
    }

    const previousScore = Number(grade.total_score ?? 0);
    const newScore = Math.round(parsed.data.total_score * 10) / 10;

    const updates: Record<string, unknown> = {
      total_score: newScore,
      ai_feedback: parsed.data.ai_feedback.trim(),
      grading_status: parsed.data.grading_status,
      reviewed_by: user.id,
    };
    if (parsed.data.grading_status === "approved") {
      updates.approved_at = new Date().toISOString();
    }

    const { data: updatedGrade, error: upErr } = await supabase
      .from("grades")
      .update(updates)
      .eq("id", grade.id)
      .select("*")
      .single();

    if (upErr || !updatedGrade) {
      return NextResponse.json(
        { error: "Gagal menyimpan revisi nilai." },
        { status: 500 }
      );
    }

    if (parsed.data.details) {
      for (const item of parsed.data.details) {
        if (!isUuid(item.id)) continue;
        await supabase
          .from("grade_details")
          .update({
            score: item.score,
            feedback: item.feedback,
          })
          .eq("id", item.id)
          .eq("grade_id", grade.id);
      }
    }

    await insertAuditLog(supabase, {
      user_id: user.id,
      action:
        parsed.data.grading_status === "approved"
          ? "grade_approved"
          : "grade_revised",
      entity_type: "grade",
      entity_id: grade.id,
      metadata: {
        previous_score: previousScore,
        new_score: newScore,
        status: parsed.data.grading_status,
      },
    });

    return NextResponse.json({
      ok: true,
      grade: {
        ...updatedGrade,
        total_score: Number(updatedGrade.total_score),
        confidence: Number(updatedGrade.confidence ?? 0),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Gagal menyimpan revisi nilai." },
      { status: 500 }
    );
  }
}
