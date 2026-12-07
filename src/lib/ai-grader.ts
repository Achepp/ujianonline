import { stripHtml } from "@/lib/utils";
import type { Answer, Question, Rubric } from "@/types/database";

export interface CriterionEvaluation {
  question_id: string;
  rubric_id: string;
  score: number;
  feedback: string;
}

export interface GradingResult {
  total_score: number;
  confidence: number;
  ai_feedback: string;
  details: CriterionEvaluation[];
  provider: "openai" | "gemini" | "rubric-engine";
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gi, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);
}

async function tryOpenAIGrading(
  prompt: string
): Promise<Omit<GradingResult, "provider"> | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        response_format: { type: "json_object" },
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "Anda adalah asisten penilai esai akademik berbasis rubrik. Kembalikan JSON valid dengan field: total_score (0-100), confidence (0-1), ai_feedback (Bahasa Indonesia), details (array of {question_id, rubric_id, score, feedback}).",
          },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch {
    return null;
  }
}

async function tryGeminiGrading(
  prompt: string
): Promise<Omit<GradingResult, "provider"> | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function evaluateLocally(
  questions: Question[],
  rubrics: Rubric[],
  answers: Answer[]
): GradingResult {
  const details: CriterionEvaluation[] = [];
  let weightedSum = 0;
  let totalWeight = 0;
  let totalWords = 0;

  for (const question of questions) {
    const qRubrics = rubrics.filter((r) => r.question_id === question.id);
    const answerObj = answers.find((a) => a.question_id === question.id);
    const plainAnswer = stripHtml(answerObj?.answer_text ?? "");
    const answerTokens = new Set(tokenize(plainAnswer));
    const words = plainAnswer ? plainAnswer.split(/\s+/).length : 0;
    totalWords += words;
    const paragraphs = (answerObj?.answer_text ?? "")
      .split(/<\/p>|<br\s*\/?>|\n/i)
      .filter((p) => stripHtml(p).length > 15).length;

    let questionScore = 0;
    let questionMax = 0;

    for (const rubric of qRubrics) {
      questionMax += rubric.max_score;
      if (words === 0) {
        details.push({
          question_id: question.id,
          rubric_id: rubric.id,
          score: 0,
          feedback: "Belum ada jawaban yang diisi untuk kriteria ini.",
        });
        continue;
      }

      const referenceTokens = new Set([
        ...tokenize(question.question_text),
        ...tokenize(rubric.criterion_name),
        ...tokenize(rubric.description),
        ...tokenize(rubric.evaluation_guidelines),
      ]);

      let overlap = 0;
      referenceTokens.forEach((tok) => {
        if (answerTokens.has(tok)) overlap += 1;
      });
      const coverageRatio =
        referenceTokens.size > 0
          ? Math.min(1, overlap / Math.max(4, referenceTokens.size * 0.35))
          : 0.5;
      const depthRatio = Math.min(1, words / 65);
      const structureBonus = paragraphs >= 2 ? 0.12 : 0.04;

      const rawRatio = Math.min(
        0.96,
        Math.max(0.2, coverageRatio * 0.55 + depthRatio * 0.35 + structureBonus)
      );
      const computedScore = Math.round(rubric.max_score * rawRatio * 10) / 10;
      questionScore += computedScore;

      let feedback = "";
      if (rawRatio >= 0.8) {
        feedback = `Cakupan konsep untuk "${rubric.criterion_name}" sudah kuat, terstruktur, dan selaras dengan pedoman rubrik.`;
      } else if (rawRatio >= 0.6) {
        feedback = `Penjelasan pada kriteria "${rubric.criterion_name}" cukup baik, namun kedalaman analisis atau contoh pendukung masih dapat diperkaya.`;
      } else {
        feedback = `Jawaban untuk "${rubric.criterion_name}" masih terlalu ringkas dan perlu penjabaran konsep yang lebih lengkap.`;
      }

      details.push({
        question_id: question.id,
        rubric_id: rubric.id,
        score: computedScore,
        feedback,
      });
    }

    const normalizedQuestionPct =
      questionMax > 0 ? (questionScore / questionMax) * 100 : 0;
    weightedSum += normalizedQuestionPct * question.weight;
    totalWeight += question.weight;
  }

  const totalScore =
    totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 10) / 10 : 0;
  const confidence =
    totalWords >= 80 ? 0.88 : totalWords >= 30 ? 0.78 : totalWords > 0 ? 0.65 : 0.95;

  const ai_feedback =
    totalWords === 0
      ? "Mahasiswa tidak mengisi jawaban pada sesi ujian ini. Diperlukan peninjauan dosen."
      : totalScore >= 80
        ? "Secara keseluruhan jawaban menunjukkan pemahaman konsep yang matang, alur analisis jelas, dan relevan dengan rubrik penilaian. Nilai masih berstatus draf hingga disetujui dosen."
        : totalScore >= 60
          ? "Jawaban sudah menjawab inti pertanyaan, namun beberapa kriteria rubrik memerlukan pendalaman argumen serta contoh kasus yang lebih spesifik. Silakan tinjau skor per kriteria."
          : "Jawaban masih terlalu singkat dan belum memenuhi sebagian besar indikator rubrik. Disarankan peninjauan manual oleh dosen.";

  return {
    total_score: totalScore,
    confidence,
    ai_feedback,
    details,
    provider: "rubric-engine",
  };
}

export async function runRubricGrading(params: {
  questions: Question[];
  rubrics: Rubric[];
  answers: Answer[];
}): Promise<GradingResult> {
  const { questions, rubrics, answers } = params;

  const payloadForLLM = questions.map((q) => ({
    question_id: q.id,
    question_text: q.question_text,
    weight: q.weight,
    answer: stripHtml(answers.find((a) => a.question_id === q.id)?.answer_text ?? ""),
    rubrics: rubrics
      .filter((r) => r.question_id === q.id)
      .map((r) => ({
        rubric_id: r.id,
        criterion_name: r.criterion_name,
        max_score: r.max_score,
        guidelines: r.evaluation_guidelines,
      })),
  }));

  const prompt = `Evaluasi jawaban esai berikut berdasarkan rubrik per soal secara objektif (bukan sekadar mencocokkan kata kunci). Kembalikan JSON dengan total_score (0-100), confidence (0-1), ai_feedback (Bahasa Indonesia), dan details ([{question_id, rubric_id, score, feedback}]).\n\nData:\n${JSON.stringify(payloadForLLM, null, 2)}`;

  const openAIResult = await tryOpenAIGrading(prompt);
  if (openAIResult && Array.isArray(openAIResult.details)) {
    return { ...openAIResult, provider: "openai" };
  }

  const geminiResult = await tryGeminiGrading(prompt);
  if (geminiResult && Array.isArray(geminiResult.details)) {
    return { ...geminiResult, provider: "gemini" };
  }

  return evaluateLocally(questions, rubrics, answers);
}
