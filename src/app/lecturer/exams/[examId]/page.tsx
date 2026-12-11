"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { FormattedQuestionText } from "@/components/exam/FormattedQuestionText";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Modal } from "@/components/ui/Modal";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import type { Exam, ExamStatus, Question, Rubric } from "@/types/database";

interface QuestionWithRubrics extends Question {
  rubrics: Rubric[];
}

export default function ExamBuilderPage() {
  const params = useParams<{ examId: string }>();
  const [exam, setExam] = useState<Exam | null>(null);
  const [courseName, setCourseName] = useState("");
  const [questions, setQuestions] = useState<QuestionWithRubrics[]>([]);
  const [lecturerName, setLecturerName] = useState("Dosen");
  const [lecturerAvatar, setLecturerAvatar] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newQuestionText, setNewQuestionText] = useState("");
  const [newQuestionWeight, setNewQuestionWeight] = useState(50);
  const [saving, setSaving] = useState(false);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadText, setUploadText] = useState("");
  const [uploadFileName, setUploadFileName] = useState("");

  const [activeRubricQ, setActiveRubricQ] = useState<QuestionWithRubrics | null>(
    null
  );
  const [draftRubrics, setDraftRubrics] = useState<
    Array<{
      id?: string;
      criterion_name: string;
      description: string;
      max_score: number;
      evaluation_guidelines: string;
    }>
  >([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [meRes, examRes] = await Promise.all([
        fetch("/api/auth/me", { cache: "no-store" }),
        fetch(`/api/lecturer/exams/${params.examId}`),
      ]);
      const meJson = await meRes.json();
      if (meJson.user?.full_name) setLecturerName(meJson.user.full_name);
      if (meJson.user) setLecturerAvatar(meJson.user.avatar_url ?? null);

      const json = await examRes.json();
      if (!examRes.ok) {
        setError(json.error ?? "Gagal memuat detail ujian.");
        return;
      }
      setExam(json.exam);
      setCourseName(`${json.course.course_code} · ${json.course.course_name}`);
      setQuestions(json.questions ?? []);
    } catch {
      setError("Koneksi gagal saat memuat ujian.");
    } finally {
      setLoading(false);
    }
  }, [params.examId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const patchExam = async (action: string, payload: Record<string, unknown>) => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/lecturer/exams/${params.examId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payload }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal menyimpan perubahan.");
        return false;
      }
      setExam(json.exam);
      setQuestions(json.questions ?? []);
      return true;
    } catch {
      setError("Koneksi terputus saat menyimpan.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (status: ExamStatus) => {
    const ok = await patchExam("update_exam", { status });
    if (ok) setNotice(`Status ujian diperbarui menjadi ${status}.`);
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuestionText.trim()) return;
    const ok = await patchExam("add_question", {
      question_text: newQuestionText,
      weight: Number(newQuestionWeight),
    });
    if (ok) {
      setNewQuestionText("");
      setNotice("Soal esai dan rubrik awal berhasil ditambahkan.");
    }
  };

  const handleDeleteQuestion = async (questionId: string) => {
    const ok = await patchExam("delete_question", { question_id: questionId });
    if (ok) setNotice("Soal berhasil dihapus.");
  };

  const handleFileRead = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);
    try {
      const text = await file.text();
      // Filter printable text for basic DOCX/PDF/TXT extraction preview
      const cleaned = text
        .replace(/[^\x20-\x7E\n\r\t\u00C0-\u024F]/g, " ")
        .replace(/\s{3,}/g, "\n")
        .trim();
      setUploadText(
        cleaned.length > 15
          ? cleaned
          : "1. Tuliskan soal pertama dari dokumen Anda di sini.\n2. Tuliskan soal kedua dari dokumen Anda di sini."
      );
    } catch {
      setUploadText("");
    }
  };

  const handleImportQuestions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadText.trim()) return;
    const ok = await patchExam("import_questions", {
      raw_text: uploadText,
      file_name: uploadFileName || "dokumen-soal",
    });
    if (ok) {
      setUploadModalOpen(false);
      setUploadText("");
      setUploadFileName("");
      setNotice("Soal berhasil diekstrak dan ditambahkan ke ujian.");
    }
  };

  const openRubricEditor = (q: QuestionWithRubrics) => {
    setActiveRubricQ(q);
    setDraftRubrics(
      q.rubrics.map((r) => ({
        id: r.id,
        criterion_name: r.criterion_name,
        description: r.description,
        max_score: r.max_score,
        evaluation_guidelines: r.evaluation_guidelines,
      }))
    );
  };

  const handleSaveRubrics = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRubricQ) return;
    const ok = await patchExam("save_rubrics", {
      question_id: activeRubricQ.id,
      rubrics: draftRubrics,
    });
    if (ok) {
      setActiveRubricQ(null);
      setNotice("Rubrik penilaian berhasil disimpan (internal dosen).");
    }
  };

  const draftRubricTotal = draftRubrics.reduce(
    (sum, r) => sum + (Number(r.max_score) || 0),
    0
  );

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
      topAction={
        <button
          type="button"
          onClick={() => setUploadModalOpen(true)}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-6px_rgba(102,117,247,0.55)] hover:bg-[#5363EA]"
        >
          <Upload className="h-4 w-4" />
          <span>Upload Soal (PDF/DOCX)</span>
        </button>
      }
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/lecturer/exams"
          className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-[#52607A] hover:text-[#1E293B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Kembali ke Daftar Ujian</span>
        </Link>

        {exam && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-semibold text-[#52607A]">
              Status Ujian:
            </label>
            <select
              aria-label="Ubah status ujian"
              value={exam.status}
              onChange={(e) => handleStatusChange(e.target.value as ExamStatus)}
              disabled={saving}
              className="h-10 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-[#1E293B]"
            >
              <option value="draft">Draft</option>
              <option value="scheduled">Scheduled</option>
              <option value="published">Published</option>
              <option value="ongoing">Ongoing</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        )}
      </div>

      {notice && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading && (
        <div className="rounded-2xl bg-white p-10 text-center text-sm text-[#52607A]">
          Memuat editor soal dan rubrik...
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {!loading && exam && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-wide text-[#5363EA]">
              {courseName}
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-[#1E293B]">
              {exam.title}
            </h1>
            <p className="mt-1 text-sm text-[#52607A]">
              Durasi {exam.duration_minutes} menit · {questions.length} soal
              esai terdaftar. Rubrik di bawah hanya dapat diakses dosen dan
              sistem penilaian AI.
            </p>
          </div>

          {/* Question List */}
          <div className="space-y-4">
            {questions.length === 0 ? (
              <div className="rounded-2xl bg-white p-8 text-center">
                <p className="font-bold text-[#1E293B]">
                  Belum ada soal pada ujian ini
                </p>
                <p className="mt-1 text-sm text-[#52607A]">
                  Tambahkan soal esai secara manual di bawah atau unggah file
                  soal.
                </p>
              </div>
            ) : (
              questions.map((q) => {
                const rubricTotal = q.rubrics.reduce(
                  (acc, r) => acc + r.max_score,
                  0
                );
                return (
                  <article
                    key={q.id}
                    className="rounded-2xl bg-white p-5 shadow-[0_6px_20px_-14px_rgba(30,41,59,0.2)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EEF0FF] text-xs font-bold text-[#4352D8]">
                          {q.question_order}
                        </span>
                        <StatusBadge tone="indigo">
                          Bobot Soal: {q.weight}
                        </StatusBadge>
                        <StatusBadge
                          tone={rubricTotal === 100 ? "green" : "amber"}
                        >
                          Total Rubrik: {rubricTotal}
                        </StatusBadge>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openRubricEditor(q)}
                          className="min-h-9 cursor-pointer rounded-full bg-[#EEF0FF] px-4 text-xs font-bold text-[#4352D8] hover:bg-[#E1E5FF]"
                        >
                          Kelola Rubrik ({q.rubrics.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(q.id)}
                          aria-label={`Hapus soal ${q.question_order}`}
                          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <FormattedQuestionText
                      text={q.question_text}
                      variant="compact"
                      className="mt-3"
                    />

                    {q.rubrics.length > 0 && (
                      <div className="mt-4 grid grid-cols-1 gap-2 rounded-xl bg-[#F8FAFE] p-3 sm:grid-cols-2 lg:grid-cols-3">
                        {q.rubrics.map((r) => (
                          <div
                            key={r.id}
                            className="rounded-xl bg-white p-3 border border-slate-100"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#1E293B]">
                                {r.criterion_name}
                              </span>
                              <span className="text-xs font-extrabold text-[#5363EA]">
                                {r.max_score}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-[#52607A]">
                              {r.description || r.evaluation_guidelines}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          {/* Add Question Form */}
          <form
            onSubmit={handleAddQuestion}
            className="rounded-2xl bg-white p-5 shadow-xs"
          >
            <h2 className="text-base font-bold text-[#1E293B]">
              Tambah Soal Esai Manual
            </h2>
            <p className="mt-1 text-xs text-[#52607A]">
              Setiap soal baru otomatis dilengkapi template rubrik yang dapat
              Anda sesuaikan.
            </p>
            <div className="mt-4 space-y-3">
              <textarea
                rows={5}
                required
                value={newQuestionText}
                onChange={(e) => setNewQuestionText(e.target.value)}
                placeholder={
                  "Contoh:\nAnalisis UML\n\nDeskripsi studi kasus...\n\nPertanyaan:\n1. Identifikasi aktor...\n2. Analisis kebutuhan..."
                }
                className="w-full rounded-2xl border border-slate-200 bg-[#F8FAFE] p-3.5 text-sm text-[#1E293B] focus:border-[#6675F7] focus:bg-white focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm font-medium text-[#52607A]">
                  <span>Bobot Soal:</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={newQuestionWeight}
                    onChange={(e) =>
                      setNewQuestionWeight(Number(e.target.value))
                    }
                    className="h-10 w-24 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-[#1E293B]"
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white hover:bg-[#5363EA] disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>Tambah Soal</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Upload Soal Modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title="Upload & Ekstrak Soal (PDF / DOCX / TXT)"
        subtitle="Pilih berkas dokumen soal atau tempel teks soal bernomor agar sistem memecahnya menjadi soal terstruktur."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleImportQuestions} className="space-y-4">
          <div className="rounded-2xl border border-dashed border-[#B6C0FC] bg-[#F8FAFE] p-4">
            <input
              type="file"
              accept=".txt,.pdf,.docx,.md"
              onChange={handleFileRead}
              className="block w-full text-sm text-[#52607A] file:mr-4 file:rounded-full file:border-0 file:bg-[#EEF0FF] file:px-4 file:py-2 file:text-xs file:font-bold file:text-[#4352D8] hover:file:bg-[#E1E5FF]"
            />
            {uploadFileName && (
              <p className="mt-2 text-xs font-semibold text-[#4352D8]">
                Berkas dipilih: {uploadFileName}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Pratinjau Teks Soal Terekstrak (pisahkan dengan nomor 1., 2., dst.)
            </label>
            <textarea
              rows={6}
              required
              value={uploadText}
              onChange={(e) => setUploadText(e.target.value)}
              placeholder={"1. Jelaskan konsep ...\n2. Analisis dampak ..."}
              className="w-full rounded-2xl border border-slate-200 p-3.5 text-sm text-[#1E293B]"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setUploadModalOpen(false)}
              className="min-h-11 cursor-pointer rounded-full border border-slate-200 px-5 text-sm font-semibold text-[#52607A]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 cursor-pointer rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white hover:bg-[#5363EA]"
            >
              Ekstrak & Simpan Soal
            </button>
          </div>
        </form>
      </Modal>

      {/* Rubric Builder Modal */}
      <Modal
        open={Boolean(activeRubricQ)}
        onClose={() => setActiveRubricQ(null)}
        title={`Rubrik Penilaian Soal #${activeRubricQ?.question_order ?? ""}`}
        subtitle="Rubrik ini bersifat internal dosen dan digunakan oleh AI sebagai dasar penilaian objektif."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveRubrics} className="space-y-4">
          <div className="flex items-center justify-between rounded-xl bg-[#F4F6FC] px-4 py-2.5 text-xs font-bold">
            <span className="text-[#52607A]">Total Bobot Rubrik</span>
            <span
              className={
                draftRubricTotal === 100 ? "text-emerald-700" : "text-amber-700"
              }
            >
              {draftRubricTotal} / 100
            </span>
          </div>

          <div className="space-y-3">
            {draftRubrics.map((item, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-slate-200 bg-[#FAFBFF] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    required
                    value={item.criterion_name}
                    onChange={(e) => {
                      const next = [...draftRubrics];
                      next[idx].criterion_name = e.target.value;
                      setDraftRubrics(next);
                    }}
                    placeholder="Nama kriteria (mis. Pemahaman konsep)"
                    className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-[#1E293B]"
                  />
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={item.max_score}
                    onChange={(e) => {
                      const next = [...draftRubrics];
                      next[idx].max_score = Number(e.target.value);
                      setDraftRubrics(next);
                    }}
                    className="h-10 w-24 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-[#5363EA]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraftRubrics(draftRubrics.filter((_, i) => i !== idx))
                    }
                    aria-label="Hapus kriteria"
                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <input
                  type="text"
                  value={item.evaluation_guidelines}
                  onChange={(e) => {
                    const next = [...draftRubrics];
                    next[idx].evaluation_guidelines = e.target.value;
                    setDraftRubrics(next);
                  }}
                  placeholder="Pedoman penilaian untuk kriteria ini..."
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-[#334155]"
                />
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setDraftRubrics([
                ...draftRubrics,
                {
                  criterion_name: "",
                  description: "",
                  max_score: 10,
                  evaluation_guidelines: "",
                },
              ])
            }
            className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#EEF0FF] px-4 text-xs font-bold text-[#4352D8]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Tambah Kriteria</span>
          </button>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setActiveRubricQ(null)}
              className="min-h-11 cursor-pointer rounded-full border border-slate-200 px-5 text-sm font-semibold text-[#52607A]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white hover:bg-[#5363EA]"
            >
              <Save className="h-4 w-4" />
              <span>Simpan Rubrik</span>
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
