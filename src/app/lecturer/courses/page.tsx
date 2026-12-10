"use client";

import React, { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/ui/AppShell";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import { Button, Modal, StatePanel } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { isSyntheticStudentEmail, normalizeNim } from "@/lib/student-identity";
import {
  AlertTriangle,
  BookOpen,
  Download,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
  UserPlus,
} from "lucide-react";

interface CourseItem {
  id: string;
  course_name: string;
  course_code: string;
  description: string;
  enrolled_count: number;
  exam_count: number;
}

interface MemberItem {
  id: string;
  student_id: string;
  full_name: string;
  email: string;
  student_number: string;
  enrollment_status: string;
}

export default function LecturerCoursesPage() {
  const [lecturerName, setLecturerName] = useState("Dosen");
  const [lecturerAvatar, setLecturerAvatar] = useState<string | null>(null);
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Create course modal
  const [createOpen, setCreateOpen] = useState(false);
  const [courseName, setCourseName] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Members modal
  const [selectedCourse, setSelectedCourse] = useState<CourseItem | null>(null);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [stuName, setStuName] = useState("");
  const [stuNim, setStuNim] = useState("");
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberSuccess, setMemberSuccess] = useState<string | null>(null);

  // Bulk Excel import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [excelFileName, setExcelFileName] = useState<string>("");
  const [excelRows, setExcelRows] = useState<
    Array<{ student_number: string; full_name: string }>
  >([]);
  const [importingExcel, setImportingExcel] = useState(false);

  // Delete course confirmation modal
  const [deleteCourseTarget, setDeleteCourseTarget] =
    useState<CourseItem | null>(null);
  const [deletingCourse, setDeletingCourse] = useState(false);
  const [deleteCourseError, setDeleteCourseError] = useState<string | null>(
    null
  );

  const handleDeleteCourse = async () => {
    if (!deleteCourseTarget || deletingCourse) return;
    setDeletingCourse(true);
    setDeleteCourseError(null);
    try {
      const res = await fetch(`/api/courses/${deleteCourseTarget.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Gagal menghapus mata kuliah.");
      }
      setDeleteCourseTarget(null);
      await loadCourses();
    } catch (err) {
      setDeleteCourseError(
        err instanceof Error ? err.message : "Gagal menghapus mata kuliah."
      );
    } finally {
      setDeletingCourse(false);
    }
  };

  const loadCourses = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/lecturer/exams", { cache: "no-store" });
      if (!res.ok) throw new Error("Gagal memuat daftar mata kuliah.");
      const json = await res.json();
      setLecturerName(json.lecturer?.full_name ?? "Dosen");
      setLecturerAvatar(json.lecturer?.avatar_url ?? null);
      setCourses(json.courses ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCourses();
  }, []);

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course_name: courseName,
          course_code: courseCode,
          description,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal membuat mata kuliah.");
      setCreateOpen(false);
      setCourseName("");
      setCourseCode("");
      setDescription("");
      await loadCourses();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Gagal menyimpan.");
    } finally {
      setSaving(false);
    }
  };

  const openMembers = async (course: CourseItem) => {
    setSelectedCourse(course);
    setLoadingMembers(true);
    setMemberError(null);
    setMemberSuccess(null);
    setExcelRows([]);
    setExcelFileName("");
    try {
      const res = await fetch(`/api/courses/${course.id}/members`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal memuat peserta.");
      setMembers(json.members ?? []);
      setAdminConfigured(json.admin_configured !== false);
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : "Gagal memuat.");
    } finally {
      setLoadingMembers(false);
    }
  };

  const handleDownloadTemplate = async () => {
    const XLSX = await import("xlsx");
    const sampleData = [
      {
        NIM: "261011700719",
        "Nama Lengkap": "Budi Santoso",
      },
      {
        NIM: "261011700720",
        "Nama Lengkap": "Siti Aminah",
      },
    ];
    const worksheet = XLSX.utils.json_to_sheet(sampleData);
    worksheet["!cols"] = [{ wch: 18 }, { wch: 30 }];
    for (const cellRef of ["A2", "A3"]) {
      if (worksheet[cellRef]) {
        worksheet[cellRef].t = "s";
      }
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Mahasiswa");
    XLSX.writeFile(workbook, "template-import-mahasiswa.xlsx");
  };

  const handleExcelFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMemberError(null);
    setMemberSuccess(null);
    setExcelFileName(file.name);

    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error("File Excel tidak memiliki sheet data.");
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: "",
        raw: true,
      });

      const pickRawField = (
        row: Record<string, unknown>,
        candidates: string[]
      ): unknown => {
        for (const [key, val] of Object.entries(row)) {
          const normalized = key.trim().toLowerCase().replace(/[_\s-]+/g, "");
          if (candidates.includes(normalized)) {
            return val;
          }
        }
        return "";
      };

      const parsed = rawRows
        .map((row) => ({
          student_number: normalizeNim(
            pickRawField(row, [
              "nim",
              "npm",
              "studentnumber",
              "nomormahasiswa",
              "idmahasiswa",
              "noinduk",
              "nomorinduk",
              "nomorindukmahasiswa",
              "username",
            ])
          ),
          full_name: String(
            pickRawField(row, [
              "namalengkap",
              "nama",
              "fullname",
              "name",
              "namamahasiswa",
              "mahasiswa",
            ]) ?? ""
          ).trim(),
        }))
        .filter((r) => r.student_number || r.full_name);

      if (parsed.length === 0) {
        setExcelRows([]);
        setMemberError(
          "Tidak ditemukan baris mahasiswa yang sesuai. Pastikan kolom bernama NIM dan Nama Lengkap."
        );
        return;
      }

      setExcelRows(parsed);
    } catch (err) {
      setExcelRows([]);
      setMemberError(
        err instanceof Error
          ? err.message
          : "Gagal membaca file Excel. Pastikan format .xlsx, .xls, atau .csv valid."
      );
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleBulkImportSubmit = async () => {
    if (!selectedCourse || excelRows.length === 0) return;
    setImportingExcel(true);
    setMemberError(null);
    setMemberSuccess(null);
    try {
      const res = await fetch(`/api/courses/${selectedCourse.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ students: excelRows }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal mengimpor mahasiswa.");

      const summaryParts = [
        `${json.added_count ?? 0} mahasiswa masuk kelas`,
      ];
      if ((json.created_accounts_count ?? 0) > 0) {
        summaryParts.push(
          `${json.created_accounts_count} akun login baru dibuat (Username & Password: NIM)`
        );
      }
      if ((json.existing_count ?? 0) > 0) {
        summaryParts.push(`${json.existing_count} sudah terdaftar`);
      }
      if ((json.skipped_count ?? 0) > 0) {
        summaryParts.push(`${json.skipped_count} baris tidak valid dilewati`);
      }
      if ((json.failed_count ?? 0) > 0) {
        summaryParts.push(`${json.failed_count} gagal diproses`);
      }

      setExcelRows([]);
      setExcelFileName("");
      await openMembers(selectedCourse);
      setMemberSuccess(`Import selesai: ${summaryParts.join(", ")}.`);
      if (Array.isArray(json.errors) && json.errors.length > 0) {
        setMemberError(json.errors.join(" "));
      }
      await loadCourses();
    } catch (err) {
      setMemberError(
        err instanceof Error ? err.message : "Gagal mengimpor data mahasiswa."
      );
    } finally {
      setImportingExcel(false);
    }
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse) return;
    setMemberError(null);
    setMemberSuccess(null);
    try {
      const res = await fetch(`/api/courses/${selectedCourse.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: stuName,
          student_number: stuNim,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal menambahkan mahasiswa.");
      const addedNim = normalizeNim(stuNim);
      setStuName("");
      setStuNim("");
      await openMembers(selectedCourse);
      setMemberSuccess(
        json.account_created
          ? `Mahasiswa berhasil didaftarkan & akun dibuat (Username & Password: ${addedNim}).`
          : `Mahasiswa (${addedNim}) berhasil didaftarkan ke mata kuliah.`
      );
      await loadCourses();
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : "Gagal menyimpan.");
    }
  };

  const cardThemes = [
    { accent: "#5B5CE6", textAccent: "#4344D6" },
    { accent: "#5BB5E5", textAccent: "#0369A1" },
    { accent: "#7C5CE6", textAccent: "#5B3FD0" },
    { accent: "#17C983", textAccent: "#047857" },
  ];

  const filtered = courses.filter(
    (c) =>
      c.course_name.toLowerCase().includes(search.toLowerCase()) ||
      c.course_code.toLowerCase().includes(search.toLowerCase())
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
      searchPlaceholder="Cari mata kuliah..."
      topAction={
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          <span>Tambah Mata Kuliah</span>
        </Button>
      }
    >
      <div>
        <h1 className="text-2xl font-extrabold text-[#1E293B]">
          Manajemen Mata Kuliah
        </h1>
        <p className="mt-1 text-sm text-[#52607A]">
          Kelola daftar mata kuliah yang Anda ampu dan daftarkan mahasiswa
          peserta ujian.
        </p>
      </div>

      <div className="mt-6">
        {loading ? (
          <StatePanel
            variant="loading"
            title="Memuat mata kuliah"
            message="Mengambil daftar mata kuliah yang Anda kelola."
          />
        ) : error ? (
          <StatePanel
            variant="error"
            title="Gagal memuat data"
            message={error}
            action={<Button onClick={loadCourses}>Muat Ulang</Button>}
          />
        ) : filtered.length === 0 ? (
          <StatePanel
            variant="empty"
            title="Belum ada mata kuliah"
            message="Tambahkan mata kuliah baru untuk mulai membuat ujian esai."
            action={
              <Button onClick={() => setCreateOpen(true)}>
                Tambah Mata Kuliah
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((course, idx) => {
              const theme = cardThemes[idx % cardThemes.length];
              const progress =
                course.exam_count > 0
                  ? Math.min(0.92, 0.32 + course.exam_count * 0.2)
                  : 0.2;
              const radius = 24;
              const circumference = 2 * Math.PI * radius;
              const dashOffset = circumference * (1 - progress);
              const angleRad = (progress * 360 - 90) * (Math.PI / 180);
              const dotX = 30 + radius * Math.cos(angleRad);
              const dotY = 30 + radius * Math.sin(angleRad);

              return (
                <article
                  key={course.id}
                  className="group relative flex flex-col justify-between overflow-hidden rounded-[26px] border border-white bg-gradient-to-b from-white to-[#F9FAFF] p-6 pr-8 shadow-[0_14px_34px_-18px_rgba(30,41,59,0.18),0_3px_0_0_#E4E8F8] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_20px_42px_-16px_rgba(91,92,230,0.28),0_3px_0_0_#D8DDF5]"
                >
                  {/* Sculpted right-edge pull-tab */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 12 96"
                    className="pointer-events-none absolute right-0 top-[54%] h-24 w-3 -translate-y-1/2"
                  >
                    <path
                      d="M 12 0 C 12 11, 0 13, 0 23 L 0 73 C 0 83, 12 85, 12 96 Z"
                      fill={theme.accent}
                    />
                  </svg>

                  <div>
                    {/* Top Row: Outline Icon + Circular Metric Ring */}
                    <div className="flex items-start justify-between gap-4">
                      <div className="pt-1">
                        <BookOpen className="h-7 w-7 stroke-[1.75] text-[#111827]" />
                      </div>

                      <div
                        className="relative flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-full bg-[#F5F7FE]"
                        aria-label={`${course.exam_count} ujian`}
                      >
                        <svg viewBox="0 0 60 60" className="h-[60px] w-[60px]">
                          <circle
                            cx="30"
                            cy="30"
                            r={radius}
                            fill="none"
                            stroke="#E6EBF7"
                            strokeWidth="3.5"
                          />
                          <circle
                            cx="30"
                            cy="30"
                            r={radius}
                            fill="none"
                            stroke={theme.accent}
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            strokeDasharray={circumference}
                            strokeDashoffset={dashOffset}
                            transform="rotate(-90 30 30)"
                          />
                          <circle
                            cx={dotX}
                            cy={dotY}
                            r="3.2"
                            fill={theme.accent}
                          />
                        </svg>
                        <span
                          className="absolute text-[11px] font-extrabold tracking-tight"
                          style={{ color: theme.textAccent }}
                        >
                          {course.exam_count} Ujian
                        </span>
                      </div>
                    </div>

                    {/* Middle Content: Eyebrow Code, Bold Title, Dual Metric */}
                    <div className="mt-4">
                      <p className="text-[13px] font-medium text-[#64748B]">
                        {course.course_code}
                      </p>
                      <h2 className="mt-1 text-xl font-extrabold leading-snug tracking-tight text-[#111827]">
                        {course.course_name}
                      </h2>

                      <div className="mt-2.5 flex items-baseline gap-2">
                        <span className="text-lg font-extrabold tracking-tight text-[#111827]">
                          {course.enrolled_count} Mhs
                        </span>
                        <span className="text-sm font-bold text-[#94A3B8]">
                          - {course.exam_count} Ujian
                        </span>
                      </div>

                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#64748B]">
                        {course.description || "Belum ada deskripsi mata kuliah."}
                      </p>
                    </div>
                  </div>

                  {/* Bottom Action */}
                  <div className="mt-5 flex items-center gap-2 border-t border-[#EFF2FA] pt-4">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      onClick={() => openMembers(course)}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Kelola Peserta ({course.enrolled_count})</span>
                    </Button>
                    <button
                      type="button"
                      aria-label={`Hapus mata kuliah ${course.course_name}`}
                      title="Hapus mata kuliah"
                      onClick={() => {
                        setDeleteCourseError(null);
                        setDeleteCourseTarget(course);
                      }}
                      className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] transition-colors hover:bg-[#FEE2E2]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Course Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tambah Mata Kuliah Baru"
        description="Mata kuliah akan langsung tampil di katalog pemilihan mahasiswa."
      >
        <form onSubmit={handleCreateCourse} className="space-y-4">
          {formError && (
            <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
              {formError}
            </p>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Kode Mata Kuliah
            </label>
            <input
              required
              value={courseCode}
              onChange={(e) => setCourseCode(e.target.value)}
              placeholder="Contoh: IF-305"
              className="h-11 w-full rounded-xl border border-[#DCE2F0] px-3.5 text-sm"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Nama Mata Kuliah
            </label>
            <input
              required
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              placeholder="Contoh: Rekayasa Perangkat Lunak"
              className="h-11 w-full rounded-xl border border-[#DCE2F0] px-3.5 text-sm"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[#1E293B]">
              Deskripsi Singkat
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ringkasan ruang lingkup mata kuliah..."
              className="w-full rounded-xl border border-[#DCE2F0] p-3 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Batal
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Menyimpan..." : "Simpan Mata Kuliah"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Course Members Modal */}
      <Modal
        open={Boolean(selectedCourse)}
        onClose={() => setSelectedCourse(null)}
        title={`Peserta: ${selectedCourse?.course_name ?? ""}`}
        description="Tambahkan mahasiswa yang berhak mengikuti ujian pada mata kuliah ini."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-5">
          {!adminConfigured && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#92400E]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
              <div>
                <p className="font-bold">
                  Konfigurasi SUPABASE_SERVICE_ROLE_KEY diperlukan
                </p>
                <p className="mt-0.5">
                  Tambahkan <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> dari Supabase Dashboard (Project Settings → API) ke <code className="font-mono">.env.local</code> lalu restart server agar akun mahasiswa dapat dibuat otomatis saat upload.
                </p>
              </div>
            </div>
          )}

          <form
            onSubmit={handleAddStudent}
            className="grid grid-cols-1 gap-2.5 rounded-2xl bg-[#F4F6FC] p-4 sm:grid-cols-2"
          >
            <input
              required
              minLength={6}
              value={stuNim}
              onChange={(e) => setStuNim(e.target.value)}
              placeholder="NIM (Contoh: 261011700719)"
              className="h-10 rounded-xl border border-[#DCE2F0] bg-white px-3 text-xs"
            />
            <input
              required
              minLength={2}
              value={stuName}
              onChange={(e) => setStuName(e.target.value)}
              placeholder="Nama lengkap mahasiswa"
              className="h-10 rounded-xl border border-[#DCE2F0] bg-white px-3 text-xs"
            />
            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#52607A]">
                Akun login mahasiswa dibuat otomatis dengan Username = NIM dan Password = NIM.
              </span>
              <Button type="submit" size="sm">
                <UserPlus className="h-3.5 w-3.5" />
                <span>Daftarkan Mahasiswa</span>
              </Button>
            </div>
          </form>

          {/* Bulk Import from Excel (.xlsx / .xls / .csv) */}
          <div className="rounded-2xl border border-[#DCE2F0] bg-[#F8FAFE] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-[#047857]" />
                <p className="text-xs font-bold text-[#1E293B]">
                  Import Sekaligus dari Excel (.xlsx, .xls, .csv)
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#4352D8] shadow-xs hover:bg-[#EEF0FF]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh Template Excel</span>
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#52607A]">
              Siapkan kolom <strong>NIM</strong> dan <strong>Nama Lengkap</strong> pada sheet pertama. Akun login mahasiswa (Username = NIM, Password = NIM) akan dibuat otomatis.
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleExcelFileChange}
                className="hidden"
                id="excel-student-upload"
              />
              <label
                htmlFor="excel-student-upload"
                className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#DCE2F0] bg-white px-3.5 text-xs font-semibold text-[#1E293B] hover:bg-[#EEF0FF]"
              >
                <Upload className="h-3.5 w-3.5 text-[#5363EA]" />
                <span>
                  {excelFileName ? excelFileName : "Pilih File Excel"}
                </span>
              </label>

              {excelRows.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={importingExcel}
                  onClick={handleBulkImportSubmit}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>
                    {importingExcel
                      ? "Mengimpor & Membuat Akun..."
                      : `Import ${excelRows.length} Mahasiswa`}
                  </span>
                </Button>
              )}
            </div>

            {excelRows.length > 0 && (
              <div className="mt-3 overflow-hidden rounded-xl border border-[#E6EBF5] bg-white">
                <div className="bg-[#F4F6FC] px-3 py-1.5 text-[11px] font-bold text-[#52607A]">
                  Pratinjau ({excelRows.length} baris terbaca)
                </div>
                <div className="divide-y divide-[#F1F4FA] text-[11px]">
                  {excelRows.slice(0, 4).map((r, i) => (
                    <div
                      key={`${r.student_number}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
                    >
                      <span className="font-semibold text-[#1E293B]">
                        {r.student_number || "-"} · {r.full_name || "-"}
                      </span>
                      <span className="text-[#52607A]">Login: NIM / NIM</span>
                    </div>
                  ))}
                  {excelRows.length > 4 && (
                    <div className="px-3 py-1.5 text-[#64748B]">
                      + {excelRows.length - 4} baris lainnya siap diimpor
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {memberSuccess && (
            <p className="rounded-xl bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#047857]">
              {memberSuccess}
            </p>
          )}

          {memberError && (
            <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#B91C1C]">
              {memberError}
            </p>
          )}

          {loadingMembers ? (
            <p className="py-6 text-center text-xs text-[#52607A]">
              Memuat daftar peserta...
            </p>
          ) : members.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#52607A]">
              Belum ada mahasiswa terdaftar pada mata kuliah ini.
            </p>
          ) : (
            <div className="divide-y divide-[#EDF0F7] rounded-2xl border border-[#ECEFF7]">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-[#1E293B]">{m.full_name}</p>
                    <p className="text-[#52607A]">
                      {isSyntheticStudentEmail(m.email)
                        ? `NIM ${m.student_number} · Login: Username & Password NIM`
                        : `${m.student_number} · ${m.email}`}
                    </p>
                  </div>
                  <StatusBadge
                    tone={m.enrollment_status === "pending" ? "amber" : "green"}
                  >
                    {m.enrollment_status === "pending"
                      ? "Menunggu Registrasi"
                      : m.enrollment_status}
                  </StatusBadge>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Delete Course Confirmation Modal */}
      <Modal
        open={Boolean(deleteCourseTarget)}
        onClose={() => !deletingCourse && setDeleteCourseTarget(null)}
        title="Hapus Mata Kuliah"
        description="Tindakan ini permanen dan akan menghapus seluruh ujian terkait mata kuliah ini."
      >
        <div className="space-y-4">
          {deleteCourseError && (
            <p className="rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
              {deleteCourseError}
            </p>
          )}
          <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs leading-relaxed text-[#7F1D1D]">
            <p className="font-bold">
              {deleteCourseTarget?.course_code} ·{" "}
              {deleteCourseTarget?.course_name}
            </p>
            <p className="mt-1">
              Menghapus mata kuliah ini akan menghapus permanen{" "}
              <strong>{deleteCourseTarget?.exam_count ?? 0} ujian</strong>,
              soal, rubrik, sesi ujian, jawaban mahasiswa, nilai, dan{" "}
              <strong>
                {deleteCourseTarget?.enrolled_count ?? 0} keanggotaan kelas
              </strong>
              . Akun login mahasiswa tetap tersimpan di sistem.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={deletingCourse}
              onClick={() => setDeleteCourseTarget(null)}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={deletingCourse}
              onClick={handleDeleteCourse}
            >
              <Trash2 className="h-4 w-4" />
              <span>
                {deletingCourse ? "Menghapus..." : "Ya, Hapus Mata Kuliah"}
              </span>
            </Button>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}
