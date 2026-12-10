"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  FilePenLine,
  FileText,
  LayoutGrid,
  List,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { formatDateTimeID } from "@/lib/utils";

interface StudentDashboardData {
  student: {
    id: string;
    full_name: string;
    email: string;
    student_number?: string;
    avatar_url?: string | null;
  };
  selectedCourseId: string | null;
  courses: Array<{
    id: string;
    course_name: string;
    course_code: string;
    description: string;
    lecturer_name: string;
  }>;
  exams: Array<{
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
    session_status: string;
    submitted_at: string | null;
  }>;
}

export default function StudentDashboardPage() {
  const [data, setData] = useState<StudentDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedCourse, setSelectedCourse] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/student/dashboard", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal memuat dashboard mahasiswa.");
        return;
      }
      setData(json);
      if (json.selectedCourseId) {
        setSelectedCourse(json.selectedCourseId);
      }
    } catch {
      setError("Koneksi terputus saat memuat data ujian.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const filteredExams = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.exams.filter((exam) => {
      if (selectedCourse !== "all" && exam.course_id !== selectedCourse) {
        return false;
      }
      if (!q) return true;
      return (
        exam.title.toLowerCase().includes(q) ||
        exam.course_name.toLowerCase().includes(q) ||
        exam.course_code.toLowerCase().includes(q)
      );
    });
  }, [data, search, selectedCourse]);

  const navItems = [
    {
      label: "Daftar Ujian",
      href: "/student",
      icon: <FileText className="h-4 w-4" />,
      badge: data?.exams.length,
    },
  ];

  const getExamCardTheme = (sessionStatus: string, examStatus: string) => {
    if (sessionStatus === "submitted" || sessionStatus === "time_expired") {
      return {
        label: "Sudah Dikumpulkan",
        actionLabel: "Lihat Bukti",
        accent: "#17C983",
        textAccent: "#047857",
        progress: 0.96,
        ringText: "Selesai",
        icon: <CalendarCheck className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    if (
      sessionStatus === "active" ||
      sessionStatus === "in_progress" ||
      sessionStatus === "inactive"
    ) {
      return {
        label: "Sedang Dikerjakan",
        actionLabel: "Lanjutkan",
        accent: "#5B5CE6",
        textAccent: "#4344D6",
        progress: 0.68,
        ringText: null,
        icon: <FilePenLine className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    if (examStatus === "ongoing") {
      return {
        label: "Siap Dikerjakan",
        actionLabel: "Mulai Ujian",
        accent: "#5BB5E5",
        textAccent: "#0369A1",
        progress: 0.45,
        ringText: null,
        icon: <CalendarClock className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    return {
      label: "Tersedia",
      actionLabel: "Lihat Instruksi",
      accent: "#7C5CE6",
      textAccent: "#5B3FD0",
      progress: 0.25,
      ringText: null,
      icon: <CalendarDays className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
    };
  };

  return (
    <AppShell
      navItems={navItems}
      brandHref="/student"
      user={
        data
          ? {
              full_name: data.student.full_name,
              roleLabel: data.student.student_number
                ? `NIM ${data.student.student_number}`
                : "Mahasiswa",
              avatar_url: data.student.avatar_url ?? null,
            }
          : null
      }
      onAvatarChange={(nextAvatarUrl) =>
        setData((prev) =>
          prev
            ? {
                ...prev,
                student: { ...prev.student, avatar_url: nextAvatarUrl },
              }
            : prev
        )
      }
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Cari ujian atau mata kuliah..."
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1E293B]">
            Ujian Esai Anda
          </h1>
          <p className="mt-1 text-sm text-[#52607A]">
            Total {filteredExams.length} ujian pada mata kuliah yang Anda ikuti.
          </p>
        </div>

        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          <select
            aria-label="Filter mata kuliah"
            value={selectedCourse}
            onChange={(e) => setSelectedCourse(e.target.value)}
            className="h-11 min-w-0 flex-1 max-w-full truncate rounded-full border border-slate-200 bg-white px-4 text-sm font-medium text-[#1E293B] sm:w-auto sm:max-w-[280px] sm:flex-initial"
          >
            <option value="all">Semua Mata Kuliah</option>
            {data?.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.course_code} - {c.course_name}
              </option>
            ))}
          </select>

          <div className="inline-flex shrink-0 rounded-full bg-white p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="Tampilan daftar"
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition-colors ${
                viewMode === "list"
                  ? "bg-[#6675F7] text-white"
                  : "text-[#52607A] hover:bg-[#F3F5FD]"
              }`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Tampilan kartu"
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition-colors ${
                viewMode === "grid"
                  ? "bg-[#6675F7] text-white"
                  : "text-[#52607A] hover:bg-[#F3F5FD]"
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {loading && (
        <div className="mt-6 rounded-2xl bg-white p-10 text-center text-sm text-[#52607A]">
          Memuat daftar ujian Anda...
        </div>
      )}

      {!loading && error && (
        <div className="mt-6 rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-rose-700">{error}</p>
          <button
            type="button"
            onClick={loadDashboard}
            className="mt-4 inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white hover:bg-[#5363EA]"
          >
            Muat Ulang
          </button>
        </div>
      )}

      {!loading && !error && filteredExams.length === 0 && (
        <div className="mt-6 rounded-2xl bg-white p-10 text-center">
          <p className="text-base font-bold text-[#1E293B]">
            Belum ada ujian yang tersedia
          </p>
          <p className="mt-1 text-sm text-[#52607A]">
            Ujian akan muncul di sini setelah dosen mempublikasikan jadwal ujian
            untuk mata kuliah Anda.
          </p>
        </div>
      )}

      {!loading && !error && filteredExams.length > 0 && (
        <div
          className={
            viewMode === "grid"
              ? "mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3"
              : "mt-6 flex flex-col gap-4"
          }
        >
          {filteredExams.map((exam) => {
            const isSubmitted =
              exam.session_status === "submitted" ||
              exam.session_status === "time_expired";
            const theme = getExamCardTheme(exam.session_status, exam.status);
            const href = isSubmitted
              ? `/student/exams/${exam.id}/submitted`
              : `/student/exams/${exam.id}`;

            const radius = 24;
            const circumference = 2 * Math.PI * radius;
            const dashOffset = circumference * (1 - theme.progress);
            const angleRad = (theme.progress * 360 - 90) * (Math.PI / 180);
            const dotX = 30 + radius * Math.cos(angleRad);
            const dotY = 30 + radius * Math.sin(angleRad);

            return (
              <Link
                key={exam.id}
                href={href}
                className="group relative flex flex-col justify-between overflow-hidden rounded-[26px] border border-white bg-gradient-to-b from-white to-[#F9FAFF] p-6 pr-8 shadow-[0_14px_34px_-18px_rgba(30,41,59,0.18),0_3px_0_0_#E4E8F8] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_20px_42px_-16px_rgba(91,92,230,0.28),0_3px_0_0_#D8DDF5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6675F7]"
              >
                {/* Sculpted right-edge status pull-tab */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 12 96"
                  className="pointer-events-none absolute right-0 top-[56%] h-24 w-3 -translate-y-1/2"
                >
                  <path
                    d="M 12 0 C 12 11, 0 13, 0 23 L 0 73 C 0 83, 12 85, 12 96 Z"
                    fill={theme.accent}
                  />
                </svg>

                {/* Top Row: Outline Icon + Circular Metric Ring */}
                <div className="flex items-start justify-between gap-4">
                  <div className="pt-1">{theme.icon}</div>

                  <div
                    className="relative flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-full bg-[#F5F7FE]"
                    aria-label={`Status ${theme.label}`}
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
                      {theme.ringText ?? `${exam.duration_minutes}m`}
                    </span>
                  </div>
                </div>

                {/* Middle Content: Eyebrow Status, Bold Exam Title, Dual Metric */}
                <div className="mt-4">
                  <p className="text-[13px] font-medium text-[#64748B]">
                    {exam.course_code} · {theme.label}
                  </p>

                  <h2 className="mt-1 text-xl font-extrabold leading-snug tracking-tight text-[#111827] transition-colors group-hover:text-[#4352D8]">
                    {exam.title}
                  </h2>

                  <div className="mt-2.5 flex items-baseline gap-2">
                    <span className="text-lg font-extrabold tracking-tight text-[#111827]">
                      {exam.question_count} Soal
                    </span>
                    <span className="text-sm font-bold text-[#94A3B8]">
                      - {exam.duration_minutes} Menit
                    </span>
                  </div>
                </div>

                {/* Bottom Metadata Line */}
                <div className="mt-3.5 border-t border-[#EFF2FA] pt-3">
                  <p className="truncate text-xs font-medium text-[#64748B]">
                    {exam.course_name}
                  </p>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#64748B]">
                    <span className="truncate">
                      {isSubmitted && exam.submitted_at
                        ? `Dikumpulkan ${formatDateTimeID(exam.submitted_at)}`
                        : formatDateTimeID(exam.start_time)}
                    </span>
                    <span
                      className="shrink-0 font-bold transition-transform group-hover:translate-x-0.5"
                      style={{ color: theme.textAccent }}
                    >
                      {theme.actionLabel}
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
