"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/ui/AppShell";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import { Button, Modal, StatePanel } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDateTimeID } from "@/lib/utils";
import { Clock, FileEdit, Plus, Trash2 } from "lucide-react";

interface CourseOpt {
  id: string;
  course_name: string;
  course_code: string;
}

interface ExamItem {
  id: string;
  course_id: string;
  course_name: string;
  course_code: string;
  title: string;
  description: string;
  duration_minutes: number;
  start_time: string;
  end_time: string;
  status: string;
  question_count: number;
  enrolled_count: number;
}

function LecturerExamsContent() {
  const searchParams = useSearchParams();
  const [lecturerName, setLecturerName] = useState("Dosen");
  const [lecturerAvatar, setLecturerAvatar] = useState<string | null>(null);
  const [courses, setCourses] = useState<CourseOpt[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [courseId, setCourseId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const duration = 60;
  const [status, setStatus] = useState("published");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteExamTarget, setDeleteExamTarget] = useState<ExamItem | null>(
    null
  );
  const [deletingExam, setDeletingExam] = useState(false);
  const [deleteExamError, setDeleteExamError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/lecturer/exams", { cache: "no-store" });
      if (!res.ok) throw new Error("Gagal memuat daftar ujian.");
      const json = await res.json();
      setLecturerName(json.lecturer?.full_name ?? "Dosen");
      setLecturerAvatar(json.lecturer?.avatar_url ?? null);
      setCourses(json.courses ?? []);
      setExams(json.exams ?? []);
      if (!courseId && json.courses?.[0]?.id) {
        setCourseId(json.courses[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    if (searchParams.get("new") === "1") {
      setCreateOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    const now = new Date();
    const end = new Date(now.getTime() + duration * 60 * 1000 + 60 * 60 * 1000);
    try {
      const res = await fetch("/api/lecturer/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course_id: courseId,
          title,
          description,
          instructions,
          duration_minutes: Number(duration),
          start_time: now.toISOString(),
          end_time: end.toISOString(),
          status,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal membuat ujian.");
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setInstructions("");
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Gagal menyimpan.");
    } finally {
      setSaving(false);
    }
  };

  const quickUpdateStatus = async (examId: string, nextStatus: string) => {
    await fetch(`/api/lecturer/exams/${examId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_exam",
        payload: { status: nextStatus },
      }),
    });
    await loadData();
  };

  const handleDeleteExam = async () => {
    if (!deleteExamTarget || deletingExam) return;
    setDeletingExam(true);
    setDeleteExamError(null);
    try {
      const res = await fetch(`/api/lecturer/exams/${deleteExamTarget.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Gagal menghapus ujian.");
      }
      setDeleteExamTarget(null);
      await loadData();
    } catch (err) {
      setDeleteExamError(
        err instanceof Error ? err.message : "Gagal menghapus ujian."
      );
    } finally {
      setDeletingExam(false);
    }
  };

  const filtered = exams.filter(
    (e) =>
      e.title.toLowerCase().includes(search.toLowerCase()) ||
      e.course_name.toLowerCase().includes(search.toLowerCase())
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
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Cari judul ujian..."
      topAction={
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          <span>Buat Ujian Baru</span>
        </Button>
      }
    >
      <div>
        <h1 className="text-2xl font-extrabold text-[#1E293B]">
          Manajemen Ujian & Soal
        </h1>
        <p className="mt-1 text-sm text-[#52607A]">
          Atur jadwal, status publikasi, butir soal esai, dan rubrik penilaian
          internal untuk setiap ujian.
        </p>
      </div>

      <div className="mt-6">
        {loading ? (
          <StatePanel
            variant="loading"
            title="Memuat daftar ujian"
            message="Mengambil data ujian dari seluruh mata kuliah Anda."
          />
        ) : error ? (
          <StatePanel
            variant="error"
            title="Gagal memuat ujian"
            message={error}
            action={<Button onClick={loadData}>Coba Lagi</Button>}
          />
        ) : filtered.length === 0 ? (
          <StatePanel
            variant="empty"
            title="Belum ada ujian"
            message="Buat ujian baru untuk menyusun soal esai dan rubrik."
            action={<Button onClick={() => setCreateOpen(true)}>Buat Ujian</Button>}
          />
        ) : (
          <div className="space-y-3">
            {filtered.map((exam) => (
              <div
                key={exam.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#ECEFF7] bg-white p-5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-[#F3F5FD] px-2.5 py-0.5 text-xs font-bold text-[#5363EA]">
                      {exam.course_code}
                    </span>
                    <StatusBadge
                      tone={
                        exam.status === "ongoing"
                          ? "green"
                          : exam.status === "published"
                            ? "indigo"
                            : "slate"
                      }
                    >
                      {exam.status}
                    </StatusBadge>
                    <span className="inline-flex items-center gap-1 text-xs text-[#52607A]">
                      <Clock className="h-3.5 w-3.5" />
                      {exam.duration_minutes} menit
                    </span>
                  </div>
                  <h2 className="mt-2 text-base font-bold text-[#1E293B]">
                    {exam.title}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#52607A]">
                    {exam.course_name} · {exam.question_count} soal esai · Mulai{" "}
                    {formatDateTimeID(exam.start_time)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Ubah status ${exam.title}`}
                    value={exam.status}
                    onChange={(e) => quickUpdateStatus(exam.id, e.target.value)}
                    className="h-9 rounded-xl border border-[#DCE2F0] bg-[#F8FAFE] px-3 text-xs font-semibold text-[#1E293B]"
                  >
                    <option value="draft">Draft</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="published">Published</option>
                    <option value="ongoing">Ongoing</option>
                    <option value="completed">Completed</option>
                    <option value="archived">Archived</option>
                  </select>
                  <Link href={`/lecturer/exams/${exam.id}`}>
                    <Button variant="primary" size="sm">
                      <FileEdit className="h-3.5 w-3.5" />
                      <span>Kelola Soal & Rubrik</span>
                    </Button>
                  </Link>
                  <button
                    type="button"
                    aria-label={`Hapus ujian ${exam.title}`}
                    title="Hapus ujian"
                    onClick={() => {
                      setDeleteExamError(null);
                      setDeleteExamTarget(exam);
                    }}
                    className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] transition-colors hover:bg-[#FEE2E2]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Buat Ujian Esai Baru"
        description="Setelah dibuat, Anda dapat menambahkan soal manual, mengunggah dokumen soal, dan menyusun rubrik."
      >
        <form onSubmit={handleCreateExam} className="space-y-4">
          {formError && (
            <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#B91C1C]">
              {formError}
            </p>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Mata Kuliah
            </label>
            <select
              required
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#DCE2F0] bg-white px-3 text-sm"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.course_code} · {c.course_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Judul Ujian
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: UAS Analisis Sistem Informasi"
              className="h-11 w-full rounded-xl border border-[#DCE2F0] px-3.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
                Durasi Ujian (Standar)
              </label>
              <input
                type="text"
                readOnly
                value="60 menit"
                className="h-11 w-full cursor-not-allowed rounded-xl border border-[#DCE2F0] bg-[#F4F6FC] px-3.5 text-sm font-semibold text-[#52607A]"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
                Status Awal
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#DCE2F0] bg-white px-3 text-sm"
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="ongoing">Ongoing</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Deskripsi Ujian
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ringkasan materi yang diujikan..."
              className="w-full rounded-xl border border-[#DCE2F0] p-3 text-sm"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Instruksi Pengerjaan
            </label>
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Tuliskan aturan pengerjaan ujian untuk mahasiswa..."
              className="w-full rounded-xl border border-[#DCE2F0] p-3 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Batal
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Menyimpan..." : "Simpan Ujian"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteExamTarget)}
        onClose={() => !deletingExam && setDeleteExamTarget(null)}
        title="Hapus Ujian"
        description="Mata kuliah dan daftar mahasiswa tetap aman; hanya ujian ini dan datanya yang dihapus."
      >
        <div className="space-y-4">
          {deleteExamError && (
            <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
              {deleteExamError}
            </p>
          )}
          <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs leading-relaxed text-[#7F1D1D]">
            <p className="font-bold">
              {deleteExamTarget?.course_code} · {deleteExamTarget?.title}
            </p>
            <p className="mt-1">
              Menghapus ujian ini akan menghapus permanen seluruh soal, rubrik,
              sesi pengerjaan, jawaban mahasiswa, log aktivitas, dan nilai untuk
              ujian ini. Mata kuliah dan peserta mahasiswa tetap tersimpan.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={deletingExam}
              onClick={() => setDeleteExamTarget(null)}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={deletingExam}
              onClick={handleDeleteExam}
            >
              <Trash2 className="h-4 w-4" />
              <span>{deletingExam ? "Menghapus..." : "Ya, Hapus Ujian"}</span>
            </Button>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}

export default function LecturerExamsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-[#52607A]">Memuat...</div>}>
      <LecturerExamsContent />
    </Suspense>
  );
}
