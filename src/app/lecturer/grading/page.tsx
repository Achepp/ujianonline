"use client";

import { useEffect, useState, useCallback } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  Play,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { FormattedQuestionText } from "@/components/exam/FormattedQuestionText";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Modal } from "@/components/ui/Modal";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import { formatDateTimeID, stripHtml } from "@/lib/utils";

interface GradingSubmission {
  session_id: string;
  exam_id: string;
  exam_title: string;
  course_name: string;
  course_code: string;
  student_id: string;
  student_name: string;
  student_number: string;
  submitted_at: string | null;
  activity_count: number;
  grade: {
    id: string;
    total_score: number;
    grading_status: string;
    ai_feedback: string;
    confidence: number;
    approved_at: string | null;
  } | null;
  items: Array<{
    question: {
      id: string;
      question_text: string;
      question_order: number;
      weight: number;
    };
    answer_text: string;
    rubrics: Array<{
      id: string;
      criterion_name: string;
      max_score: number;
      detail_id: string | null;
      score: number;
      feedback: string;
    }>;
  }>;
}

export default function GradingDashboardPage() {
  const [submissions, setSubmissions] = useState<GradingSubmission[]>([]);
  const [exams, setExams] = useState<
    Array<{ id: string; title: string; course_name: string }>
  >([]);
  const [selectedExamId, setSelectedExamId] = useState("");
  const [lecturerName, setLecturerName] = useState("Dosen");
  const [lecturerAvatar, setLecturerAvatar] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [reviewItem, setReviewItem] = useState<GradingSubmission | null>(null);
  const [draftScore, setDraftScore] = useState<number>(0);
  const [draftFeedback, setDraftFeedback] = useState("");
  const [draftDetails, setDraftDetails] = useState<
    Record<string, { score: number; feedback: string }>
  >({});
  const [savingReview, setSavingReview] = useState(false);

  const loadGrading = useCallback(async (examFilter?: string) => {
    setLoading(true);
    setError(null);
    try {
      const q = examFilter ? `?examId=${encodeURIComponent(examFilter)}` : "";
      const res = await fetch(`/api/lecturer/grading${q}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal memuat data penilaian.");
        return;
      }
      setSubmissions(json.submissions ?? []);
      setExams(json.exams ?? []);
    } catch {
      setError("Koneksi gagal saat memuat daftar penilaian.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j.user?.full_name) setLecturerName(j.user.full_name);
        if (j.user) setLecturerAvatar(j.user.avatar_url ?? null);
      })
      .catch(() => {});
    loadGrading();
  }, [loadGrading]);

  const handleRunAI = async (sessionId?: string) => {
    const key = sessionId ?? "batch";
    setRunningId(key);
    setNotice(null);
    setError(null);
    try {
      const payload = sessionId
        ? { session_id: sessionId }
        : { exam_id: selectedExamId || exams[0]?.id };
      const res = await fetch("/api/lecturer/grading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Penilaian otomatis gagal dijalankan.");
        return;
      }
      setNotice(
        `Penilaian AI berbasis rubrik selesai untuk ${json.graded?.length ?? 1} pengumpulan. Status masih draf hingga Anda menyetujuinya.`
      );
      await loadGrading(selectedExamId || undefined);
    } catch {
      setError("Terjadi gangguan saat menjalankan penilaian AI.");
    } finally {
      setRunningId(null);
    }
  };

  const openReview = (sub: GradingSubmission) => {
    setReviewItem(sub);
    setDraftScore(sub.grade?.total_score ?? 0);
    setDraftFeedback(sub.grade?.ai_feedback ?? "");
    const detailMap: Record<string, { score: number; feedback: string }> = {};
    sub.items.forEach((it) => {
      it.rubrics.forEach((r) => {
        if (r.detail_id) {
          detailMap[r.detail_id] = { score: r.score, feedback: r.feedback };
        }
      });
    });
    setDraftDetails(detailMap);
  };

  const handleSaveReview = async (status: "needs_review" | "approved") => {
    if (!reviewItem?.grade) return;
    setSavingReview(true);
    setNotice(null);
    try {
      const details = Object.entries(draftDetails).map(([id, val]) => ({
        id,
        score: Number(val.score),
        feedback: val.feedback,
      }));
      const res = await fetch("/api/lecturer/grading", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grade_id: reviewItem.grade.id,
          total_score: Number(draftScore),
          ai_feedback: draftFeedback,
          grading_status: status,
          details,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal menyimpan revisi nilai.");
        return;
      }
      setReviewItem(null);
      setNotice(
        status === "approved"
          ? "Nilai akhir berhasil disetujui dan dicatat pada audit log."
          : "Revisi nilai berhasil disimpan."
      );
      await loadGrading(selectedExamId || undefined);
    } finally {
      setSavingReview(false);
    }
  };

  const renderGradeBadge = (status?: string) => {
    if (status === "approved") return <StatusBadge tone="green">Approved</StatusBadge>;
    if (status === "ai_graded") return <StatusBadge tone="indigo">AI Graded (Draf)</StatusBadge>;
    if (status === "needs_review") return <StatusBadge tone="amber">Needs Review</StatusBadge>;
    return <StatusBadge tone="slate">Pending</StatusBadge>;
  };

  const filtered = submissions.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.student_name.toLowerCase().includes(q) ||
      s.student_number.toLowerCase().includes(q) ||
      s.exam_title.toLowerCase().includes(q)
    );
  });

  return (
    <AppShell
      navItems={getLecturerNavItems()}
      brandHref="/lecturer"
      user={{
        full_name: lecturerName,
        roleLabel: "Dosen Pengampu",
        avatar_url: lecturerAvatar,
      }}
      onAvatarChange={setLecturerAvatar}
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Cari mahasiswa atau ujian..."
      topAction={
        exams.length > 0 ? (
          <button
            type="button"
            disabled={runningId !== null}
            onClick={() => handleRunAI()}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-6px_rgba(102,117,247,0.55)] hover:bg-[#5363EA] disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            <span>
              {runningId === "batch" ? "Menilai..." : "Nilai Otomatis (Batch)"}
            </span>
          </button>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1E293B]">
            Penilaian Otomatis Berbasis Rubrik
          </h1>
          <p className="mt-1 text-sm text-[#52607A]">
            Hasil AI bersifat draf. Dosen memegang otoritas akhir untuk merevisi
            dan menyetujui nilai.
          </p>
        </div>

        {exams.length > 0 && (
          <select
            aria-label="Filter ujian"
            value={selectedExamId}
            onChange={(e) => {
              setSelectedExamId(e.target.value);
              loadGrading(e.target.value || undefined);
            }}
            className="h-11 w-full max-w-full min-w-0 truncate rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-[#1E293B] sm:w-auto sm:max-w-xs"
          >
            <option value="">Semua Ujian</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {notice && (
        <div className="mt-4 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6 rounded-2xl bg-white p-10 text-center text-sm text-[#52607A]">
          Memuat daftar pengumpulan esai...
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-6 rounded-2xl bg-white p-10 text-center">
          <p className="font-bold text-[#1E293B]">
            Belum ada jawaban yang dikumpulkan
          </p>
          <p className="mt-1 text-sm text-[#52607A]">
            Setelah mahasiswa mengumpulkan ujian, jawaban akan muncul di sini
            untuk dinilai menggunakan rubrik.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          {filtered.map((sub) => (
            <article
              key={sub.session_id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-white p-5 shadow-[0_6px_20px_-14px_rgba(30,41,59,0.2)]"
            >
              <div>
                <p className="text-xs font-bold uppercase text-[#5363EA]">
                  {sub.course_code} · {sub.exam_title}
                </p>
                <h2 className="mt-1 text-base font-bold text-[#1E293B]">
                  {sub.student_name}{" "}
                  <span className="text-xs font-medium text-[#52607A]">
                    (NIM {sub.student_number})
                  </span>
                </h2>
                <p className="mt-1 text-xs text-[#52607A]">
                  Dikumpulkan: {formatDateTimeID(sub.submitted_at)} ·{" "}
                  {sub.activity_count} catatan aktivitas
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="text-right">
                  <p className="text-xs text-[#52607A]">Total Nilai</p>
                  <p className="text-xl font-extrabold text-[#1E293B]">
                    {sub.grade && sub.grade.grading_status !== "pending"
                      ? sub.grade.total_score
                      : "-"}
                  </p>
                </div>

                {renderGradeBadge(sub.grade?.grading_status)}

                <button
                  type="button"
                  disabled={runningId !== null}
                  onClick={() => handleRunAI(sub.session_id)}
                  className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#EEF0FF] px-4 text-xs font-bold text-[#4352D8] hover:bg-[#E1E5FF] disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>
                    {runningId === sub.session_id
                      ? "Menilai..."
                      : "Jalankan AI"}
                  </span>
                </button>

                {sub.grade && (
                  <button
                    type="button"
                    onClick={() => openReview(sub)}
                    className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#6675F7] px-4 text-xs font-bold text-white hover:bg-[#5363EA]"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Tinjau & Revisi</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Review & Manual Score Adjustment Modal */}
      <Modal
        open={Boolean(reviewItem)}
        onClose={() => setReviewItem(null)}
        title={`Penilaian: ${reviewItem?.student_name ?? ""}`}
        subtitle={
          reviewItem
            ? `${reviewItem.exam_title} · Confidence AI: ${Math.round(
                (reviewItem.grade?.confidence ?? 0) * 100
              )}%`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {reviewItem && (
          <div className="space-y-5">
            {reviewItem.items.map((it) => (
              <div
                key={it.question.id}
                className="rounded-2xl border border-slate-100 bg-[#FAFBFF] p-4 space-y-3"
              >
                <div>
                  <p className="text-xs font-bold uppercase text-[#5363EA]">
                    Soal #{it.question.question_order} (Bobot{" "}
                    {it.question.weight}%)
                  </p>
                  <FormattedQuestionText
                    text={it.question.question_text}
                    variant="compact"
                    className="mt-2"
                  />
                </div>

                <div className="rounded-xl bg-white p-3.5 text-sm leading-relaxed text-[#334155] border border-slate-100">
                  <p className="mb-1 text-xs font-bold text-[#52607A]">
                    Jawaban Mahasiswa:
                  </p>
                  {stripHtml(it.answer_text) || (
                    <span className="italic text-slate-400">
                      (Tidak ada jawaban)
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-bold text-[#1E293B]">
                    Skor per Kriteria Rubrik:
                  </p>
                  {it.rubrics.map((r) => {
                    const current = r.detail_id ? draftDetails[r.detail_id] : null;
                    return (
                      <div
                        key={r.id}
                        className="flex flex-col gap-2 rounded-xl bg-white p-3 border border-slate-100 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex-1">
                          <p className="text-xs font-bold text-[#1E293B]">
                            {r.criterion_name} (Maks. {r.max_score})
                          </p>
                          <p className="text-xs text-[#52607A]">
                            {current?.feedback ?? r.feedback}
                          </p>
                        </div>
                        {r.detail_id && (
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={r.max_score}
                            value={current?.score ?? r.score}
                            onChange={(e) =>
                              setDraftDetails((prev) => ({
                                ...prev,
                                [r.detail_id!]: {
                                  score: Number(e.target.value),
                                  feedback: prev[r.detail_id!]?.feedback ?? r.feedback,
                                },
                              }))
                            }
                            className="h-9 w-24 rounded-lg border border-slate-200 px-2.5 text-sm font-bold text-[#4352D8]"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="rounded-2xl bg-[#F4F6FC] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="text-sm font-bold text-[#1E293B]">
                  Total Nilai Akhir (0 - 100)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={100}
                  value={draftScore}
                  onChange={(e) => setDraftScore(Number(e.target.value))}
                  className="h-11 w-28 rounded-xl border border-slate-200 bg-white px-3 text-base font-extrabold text-[#4352D8]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#1E293B]">
                  Catatan Evaluasi / Feedback Dosen
                </label>
                <textarea
                  rows={3}
                  value={draftFeedback}
                  onChange={(e) => setDraftFeedback(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-[#1E293B]"
                />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={savingReview}
                onClick={() => handleSaveReview("needs_review")}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-5 text-sm font-semibold text-[#1E293B] hover:bg-slate-50"
              >
                <Save className="h-4 w-4" />
                <span>Simpan Draf</span>
              </button>
              <button
                type="button"
                disabled={savingReview}
                onClick={() => handleSaveReview("approved")}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-emerald-600 px-6 text-sm font-bold text-white hover:bg-emerald-700"
              >
                <ClipboardCheck className="h-4 w-4" />
                <span>Setujui Nilai Akhir</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
