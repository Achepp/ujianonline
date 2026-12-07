import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { invalidateCourseCatalogCache } from "@/lib/course-cache";
import {
  insertAuditLog,
  isUuid,
  STANDARD_EXAM_DURATION_MINUTES,
} from "@/lib/supabase/server";

const patchExamSchema = z.object({
  action: z.enum([
    "update_exam",
    "add_question",
    "delete_question",
    "save_rubrics",
    "import_questions",
  ]),
  payload: z.record(z.string(), z.unknown()),
});

async function loadExamQuestionsWithRubrics(
  supabase: SupabaseClient,
  examId: string
) {
  const { data: questionsData } = await supabase
    .from("questions")
    .select("*")
    .eq("exam_id", examId)
    .order("question_order", { ascending: true });

  const questionsList = questionsData ?? [];
  const questionIds = questionsList.map((q) => q.id);

  let rubricsList: Array<Record<string, unknown>> = [];
  if (questionIds.length > 0) {
    const { data: rubricsData } = await supabase
      .from("rubrics")
      .select("*")
      .in("question_id", questionIds);
    rubricsList = rubricsData ?? [];
  }

  return questionsList.map((q) => ({
    ...q,
    weight: Number(q.weight),
    rubrics: rubricsList
      .filter((r) => r.question_id === q.id)
      .map((r) => ({
        ...r,
        max_score: Number(r.max_score),
      })),
  }));
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }
  const { examId } = await context.params;
  if (!isUuid(examId)) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { supabase, user } = auth;
  const { data: exam } = await supabase
    .from("exams")
    .select("*")
    .eq("id", examId)
    .maybeSingle();

  if (!exam) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { data: course } = await supabase
    .from("courses")
    .select("*")
    .eq("id", exam.course_id)
    .eq("lecturer_id", user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke ujian ini." },
      { status: 403 }
    );
  }

  const questions = await loadExamQuestionsWithRubrics(supabase, exam.id);

  return NextResponse.json({ exam, course, questions });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }
  const { examId } = await context.params;
  if (!isUuid(examId)) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  try {
    const body = await request.json();
    const parsed = patchExamSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Permintaan tidak valid." },
        { status: 400 }
      );
    }

    const { supabase, user } = auth;
    const { data: exam } = await supabase
      .from("exams")
      .select("*")
      .eq("id", examId)
      .maybeSingle();

    if (!exam) {
      return NextResponse.json(
        { error: "Ujian tidak ditemukan." },
        { status: 404 }
      );
    }

    const { data: course } = await supabase
      .from("courses")
      .select("id")
      .eq("id", exam.course_id)
      .eq("lecturer_id", user.id)
      .maybeSingle();

    if (!course) {
      return NextResponse.json({ error: "Akses ditolak." }, { status: 403 });
    }

    const { action, payload } = parsed.data;
    let updatedExam = exam;

    if (action === "update_exam") {
      const updates: Record<string, unknown> = {
        duration_minutes: STANDARD_EXAM_DURATION_MINUTES,
      };
      if (typeof payload.title === "string" && payload.title.trim()) {
        updates.title = payload.title.trim();
      }
      if (typeof payload.description === "string") {
        updates.description = payload.description.trim();
      }
      if (typeof payload.instructions === "string") {
        updates.instructions = payload.instructions.trim();
      }
      if (
        typeof payload.status === "string" &&
        [
          "draft",
          "scheduled",
          "published",
          "ongoing",
          "completed",
          "archived",
        ].includes(payload.status)
      ) {
        updates.status = payload.status;
      }

      const { data: savedExam, error: upErr } = await supabase
        .from("exams")
        .update(updates)
        .eq("id", exam.id)
        .select("*")
        .single();

      if (upErr || !savedExam) {
        return NextResponse.json(
          { error: "Gagal memperbarui ujian." },
          { status: 500 }
        );
      }
      updatedExam = savedExam;

      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "exam_updated",
        entity_type: "exam",
        entity_id: exam.id,
        metadata: { status: updatedExam.status },
      });
    }

    if (action === "add_question") {
      const text = String(payload.question_text ?? "").trim();
      const weight = Number(payload.weight ?? 50);
      if (!text) {
        return NextResponse.json(
          { error: "Teks soal tidak boleh kosong." },
          { status: 400 }
        );
      }

      const { count } = await supabase
        .from("questions")
        .select("id", { count: "exact", head: true })
        .eq("exam_id", exam.id);

      const { data: newQ, error: qErr } = await supabase
        .from("questions")
        .insert({
          exam_id: exam.id,
          question_text: text,
          question_type: "essay",
          question_order: (count ?? 0) + 1,
          weight: Number.isFinite(weight) && weight > 0 ? weight : 50,
        })
        .select("*")
        .single();

      if (qErr || !newQ) {
        return NextResponse.json(
          { error: "Gagal menambahkan soal." },
          { status: 500 }
        );
      }

      await supabase.from("rubrics").insert([
        {
          question_id: newQ.id,
          criterion_name: "Pemahaman konsep",
          description: "Ketepatan menjelaskan teori dan konsep inti.",
          max_score: 40,
          evaluation_guidelines:
            "Menjelaskan definisi serta konsep kunci secara akurat.",
        },
        {
          question_id: newQ.id,
          criterion_name: "Analisis & Argumentasi",
          description: "Kedalaman penalaran dan relevansi contoh.",
          max_score: 40,
          evaluation_guidelines:
            "Menyajikan analisis logis disertai contoh kasus relevan.",
        },
        {
          question_id: newQ.id,
          criterion_name: "Struktur jawaban",
          description: "Kerapian susunan paragraf dan kejelasan bahasa.",
          max_score: 20,
          evaluation_guidelines: "Tersusun sistematis dan mudah dipahami.",
        },
      ]);

      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "question_added",
        entity_type: "question",
        entity_id: newQ.id,
        metadata: { exam_id: exam.id },
      });
    }

    if (action === "import_questions") {
      const rawText = String(payload.raw_text ?? "").trim();
      const sourceFileName = String(payload.file_name ?? "dokumen");
      if (!rawText) {
        return NextResponse.json(
          { error: "Tidak ada teks soal yang dapat diekstrak." },
          { status: 400 }
        );
      }

      const chunks = rawText
        .split(/\n(?=\s*(?:\d+[\.\)]|Soal\s+\d+[:\.\)]))/i)
        .map((s) =>
          s.replace(/^\s*(?:\d+[\.\)]|Soal\s+\d+[:\.\)])\s*/i, "").trim()
        )
        .filter((s) => s.length >= 10);

      const items = chunks.length > 0 ? chunks : [rawText];
      const { count } = await supabase
        .from("questions")
        .select("id", { count: "exact", head: true })
        .eq("exam_id", exam.id);

      const existingCount = count ?? 0;
      const equalWeight = Math.max(
        10,
        Math.round(100 / (existingCount + items.length))
      );

      const questionRows = items.map((text, idx) => ({
        exam_id: exam.id,
        question_text: text,
        question_type: "essay",
        question_order: existingCount + idx + 1,
        weight: equalWeight,
      }));

      const { data: insertedQuestions, error: insErr } = await supabase
        .from("questions")
        .insert(questionRows)
        .select("id");

      if (insErr || !insertedQuestions) {
        return NextResponse.json(
          { error: "Gagal mengimpor soal ke database." },
          { status: 500 }
        );
      }

      const defaultRubrics = insertedQuestions.flatMap((q) => [
        {
          question_id: q.id,
          criterion_name: "Pemahaman konsep",
          description: "Ketepatan pemahaman konsep inti pada soal.",
          max_score: 50,
          evaluation_guidelines: "Menjawab inti pertanyaan secara tepat.",
        },
        {
          question_id: q.id,
          criterion_name: "Analisis & Struktur",
          description: "Kedalaman analisis dan struktur penulisan.",
          max_score: 50,
          evaluation_guidelines: "Analisis sistematis dan argumentatif.",
        },
      ]);

      if (defaultRubrics.length > 0) {
        await supabase.from("rubrics").insert(defaultRubrics);
      }

      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "questions_imported",
        entity_type: "exam",
        entity_id: exam.id,
        metadata: { source_file: sourceFileName, count: items.length },
      });
    }

    if (action === "delete_question") {
      const questionId = String(payload.question_id ?? "");
      if (isUuid(questionId)) {
        await supabase
          .from("questions")
          .delete()
          .eq("id", questionId)
          .eq("exam_id", exam.id);

        const { data: remaining } = await supabase
          .from("questions")
          .select("id")
          .eq("exam_id", exam.id)
          .order("question_order", { ascending: true });

        for (let idx = 0; idx < (remaining ?? []).length; idx += 1) {
          await supabase
            .from("questions")
            .update({ question_order: idx + 1 })
            .eq("id", remaining![idx].id);
        }
      }
    }

    if (action === "save_rubrics") {
      const questionId = String(payload.question_id ?? "");
      const criteria = Array.isArray(payload.rubrics) ? payload.rubrics : [];

      if (!isUuid(questionId)) {
        return NextResponse.json(
          { error: "Soal tidak ditemukan." },
          { status: 404 }
        );
      }

      const { data: ownsQuestion } = await supabase
        .from("questions")
        .select("id")
        .eq("id", questionId)
        .eq("exam_id", exam.id)
        .maybeSingle();

      if (!ownsQuestion) {
        return NextResponse.json(
          { error: "Soal tidak ditemukan." },
          { status: 404 }
        );
      }

      const { data: existingRubrics } = await supabase
        .from("rubrics")
        .select("id")
        .eq("question_id", questionId);
      const existingIds = new Set((existingRubrics ?? []).map((r) => r.id));

      const toUpdate: Array<{
        id: string;
        question_id: string;
        criterion_name: string;
        description: string;
        max_score: number;
        evaluation_guidelines: string;
      }> = [];
      const toInsert: Array<{
        question_id: string;
        criterion_name: string;
        description: string;
        max_score: number;
        evaluation_guidelines: string;
      }> = [];
      const keptIds = new Set<string>();

      for (const item of criteria) {
        const c = item as Record<string, unknown>;
        const name = String(c.criterion_name ?? "").trim();
        const maxScore = Number(c.max_score ?? 0);
        if (!name || !Number.isFinite(maxScore) || maxScore <= 0) continue;

        const base = {
          question_id: questionId,
          criterion_name: name,
          description: String(c.description ?? "").trim(),
          max_score: maxScore,
          evaluation_guidelines: String(c.evaluation_guidelines ?? "").trim(),
        };

        if (isUuid(c.id) && existingIds.has(c.id)) {
          keptIds.add(c.id);
          toUpdate.push({ id: c.id, ...base });
        } else {
          toInsert.push(base);
        }
      }

      const idsToDelete = Array.from(existingIds).filter(
        (id) => !keptIds.has(id)
      );
      if (idsToDelete.length > 0) {
        await supabase.from("rubrics").delete().in("id", idsToDelete);
      }
      if (toUpdate.length > 0) {
        await supabase.from("rubrics").upsert(toUpdate, { onConflict: "id" });
      }
      if (toInsert.length > 0) {
        await supabase.from("rubrics").insert(toInsert);
      }

      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "rubric_updated",
        entity_type: "question",
        entity_id: questionId,
        metadata: { criteria_count: toUpdate.length + toInsert.length },
      });
    }

    const questions = await loadExamQuestionsWithRubrics(supabase, exam.id);
    return NextResponse.json({ exam: updatedExam, questions });
  } catch {
    return NextResponse.json(
      { error: "Gagal memperbarui ujian." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  const { examId } = await context.params;
  if (!isUuid(examId)) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { supabase, user } = auth;
  const { data: exam } = await supabase
    .from("exams")
    .select("id, course_id, title")
    .eq("id", examId)
    .maybeSingle();

  if (!exam) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", exam.course_id)
    .eq("lecturer_id", user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke ujian ini." },
      { status: 403 }
    );
  }

  const { error: deleteErr } = await supabase
    .from("exams")
    .delete()
    .eq("id", examId);

  if (deleteErr) {
    return NextResponse.json(
      { error: "Gagal menghapus ujian." },
      { status: 500 }
    );
  }

  invalidateCourseCatalogCache();

  await insertAuditLog(supabase, {
    user_id: user.id,
    action: "exam_deleted",
    entity_type: "exam",
    entity_id: examId,
    metadata: {
      course_id: exam.course_id,
      title: exam.title,
    },
  });

  return NextResponse.json({
    ok: true,
    deleted_exam_id: examId,
  });
}
