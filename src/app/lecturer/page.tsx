"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/ui/AppShell";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Button, StatePanel } from "@/components/ui/primitives";
import { formatDateTimeID } from "@/lib/utils";
import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  LayoutGrid,
  List,
  Plus,
} from "lucide-react";

interface LecturerExamItem {
  id: string;
  course_id: string;
  course_name: string;
  course_code: string;
  title: string;
  description: string;
  duration_minutes: number;
  start_time: string;
  status: string;
  question_count: number;
  enrolled_count: number;
  active_sessions: number;
  submitted_sessions: number;
}

interface LecturerDashboardPayload {
  lecturer: {
    id: string;
    full_name: string;
    email: string;
    avatar_url?: string | null;
  };
  courses: Array<{
    id: string;
    course_name: string;
    course_code: string;
    enrolled_count: number;
    exam_count: number;
  }>;
  exams: LecturerExamItem[];
}

export default function LecturerDashboardPage() {
  const [data, setData] = useState<LecturerDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/lecturer/exams", { cache: "no-store" });
      if (!res.ok) throw new Error("Gagal memuat dashboard dosen.");
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filteredExams = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    if (!q) return data.exams;
    return data.exams.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.course_name.toLowerCase().includes(q) ||
        e.course_code.toLowerCase().includes(q)
    );
  }, [data, search]);

  const getExamCardTheme = (exam: LecturerExamItem) => {
    const participation =
      exam.enrolled_count > 0
        ? Math.min(
            1,
            (exam.active_sessions + exam.submitted_sessions) / exam.enrolled_count
          )
        : 0;
    const pct = Math.round(participation * 100);

    if (exam.status === "ongoing") {
      return {
        label: "Berlangsung",
        accent: "#5B5CE6",
        textAccent: "#4344D6",
        progress: Math.max(0.18, participation),
        ringText: `${pct}%`,
        icon: <CalendarCheck className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    if (exam.status === "published" || exam.status === "scheduled") {
      return {
        label: exam.status === "published" ? "Dipublikasikan" : "Terjadwal",
        accent: "#5BB5E5",
        textAccent: "#0369A1",
        progress: 0.42,
        ringText: `${exam.duration_minutes}m`,
        icon: <CalendarClock className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    if (exam.status === "completed") {
      return {
        label: "Selesai",
        accent: "#17C983",
        textAccent: "#047857",
        progress: 0.96,
        ringText: `${pct}%`,
        icon: <CalendarCheck className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    return {
      label: exam.status === "archived" ? "Diarsipkan" : "Draft",
      accent: "#7C5CE6",
      textAccent: "#5B3FD0",
      progress: 0.22,
      ringText: `${exam.duration_minutes}m`,
      icon: <CalendarDays className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
    };
  };

  const statusTone = (status: string) => {
    if (status === "ongoing") return "green" as const;
    if (status === "published" || status === "scheduled") return "indigo" as const;
    if (status === "completed") return "slate" as const;
    return "amber" as const;
  };

  return (
    <AppShell
      navItems={getLecturerNavItems()}
      brandHref="/lecturer"
      user={
        data
          ? {
              full_name: data.lecturer.full_name,
              roleLabel: "Dosen Pengampu",
              avatar_url: data.lecturer.avatar_url ?? null,
            }
          : null
      }
      onAvatarChange={(nextAvatarUrl) =>
        setData((prev) =>
          prev
            ? {
                ...prev,
                lecturer: { ...prev.lecturer, avatar_url: nextAvatarUrl },
              }
            : prev
        )
      }
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Cari ujian atau mata kuliah..."
      topAction={
        <Link href="/lecturer/exams?new=1">
          <Button variant="primary" size="md">
            <Plus className="h-4 w-4" />
            <span>Buat Ujian</span>
          </Button>
        </Link>
      }
    >
      {/* Header matching screenshot Documents header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#1E293B]">
            Ujian & Mata Kuliah
          </h1>
          <p className="mt-0.5 text-xs font-semibold text-[#52607A]">
            Total: {data?.exams.length ?? 0} Ujian · {data?.courses.length ?? 0}{" "}
            Mata Kuliah
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Tampilan daftar"
            onClick={() => setViewMode("list")}
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
              viewMode === "list"
                ? "bg-[#6675F7] text-white"
                : "bg-white text-[#52607A] hover:bg-[#EEF0FF]"
            }`}
          >
            <List className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Tampilan grid"
            onClick={() => setViewMode("grid")}
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
              viewMode === "grid"
                ? "bg-[#6675F7] text-white"
                : "bg-white text-[#52607A] hover:bg-[#EEF0FF]"
            }`}
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-6">
        {loading ? (
          <StatePanel
            variant="loading"
            title="Memuat data dosen"
            message="Mengambil daftar mata kuliah dan ujian Anda."
          />
        ) : error ? (
          <StatePanel
            variant="error"
            title="Gagal memuat dashboard"
            message={error}
            action={
              <Button variant="primary" onClick={loadData}>
                Coba Lagi
              </Button>
            }
          />
        ) : filteredExams.length === 0 ? (
          <StatePanel
            variant="empty"
            title="Belum ada ujian"
            message="Buat ujian esai pertama Anda, susun rubrik penilaian, lalu publikasikan ke mahasiswa."
            action={
              <Link href="/lecturer/exams?new=1">
                <Button variant="primary">Buat Ujian Baru</Button>
              </Link>
            }
          />
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {filteredExams.map((exam) => {
              const theme = getExamCardTheme(exam);
              const radius = 24;
              const circumference = 2 * Math.PI * radius;
              const dashOffset = circumference * (1 - theme.progress);
              const angleRad = (theme.progress * 360 - 90) * (Math.PI / 180);
              const dotX = 30 + radius * Math.cos(angleRad);
              const dotY = 30 + radius * Math.sin(angleRad);

              return (
                <article
                  key={exam.id}
                  className="group relative flex flex-col justify-between overflow-hidden rounded-[26px] border border-white bg-gradient-to-b from-white to-[#F9FAFF] p-6 pr-8 shadow-[0_14px_34px_-18px_rgba(30,41,59,0.18),0_3px_0_0_#E4E8F8] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_20px_42px_-16px_rgba(91,92,230,0.28),0_3px_0_0_#D8DDF5]"
                >
                  {/* Sculpted right-edge status pull-tab */}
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
                          {theme.ringText}
                        </span>
                      </div>
                    </div>

                    {/* Middle Content: Eyebrow, Bold Title, Dual Metric */}
                    <div className="mt-4">
                      <p className="text-[13px] font-medium text-[#64748B]">
                        {exam.course_code} · {theme.label}
                      </p>
                      <h2 className="mt-1 text-xl font-extrabold leading-snug tracking-tight text-[#111827]">
                        {exam.title}
                      </h2>

                      <div className="mt-2.5 flex items-baseline gap-2">
                        <span className="text-lg font-extrabold tracking-tight text-[#111827]">
                          {exam.enrolled_count} Peserta
                        </span>
                        <span className="text-sm font-bold text-[#94A3B8]">
                          - {exam.question_count} Soal
                        </span>
                      </div>

                      <p className="mt-2 truncate text-xs font-medium text-[#64748B]">
                        {exam.course_name} · {formatDateTimeID(exam.start_time)}
                      </p>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="mt-5 flex gap-2 border-t border-[#EFF2FA] pt-4">
                    <Link href={`/lecturer/exams/${exam.id}`} className="flex-1">
                      <Button variant="secondary" size="sm" className="w-full">
                        Soal & Rubrik
                      </Button>
                    </Link>
                    <Link
                      href={`/lecturer/monitoring?examId=${exam.id}`}
                      className="flex-1"
                    >
                      <Button variant="outline" size="sm" className="w-full">
                        Monitor
                      </Button>
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[#ECEFF7] bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#EDF0F7] bg-[#F8FAFE] text-xs font-bold text-[#52607A]">
                <tr>
                  <th className="px-4 py-3">Ujian</th>
                  <th className="px-4 py-3">Mata Kuliah</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Peserta</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF0F7]">
                {filteredExams.map((exam) => (
                  <tr key={exam.id} className="hover:bg-[#FAFBFD]">
                    <td className="px-4 py-3.5 font-bold text-[#1E293B]">
                      {exam.title}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[#52607A]">
                      {exam.course_code} · {exam.course_name}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusBadge tone={statusTone(exam.status)}>
                        {exam.status}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[#52607A]">
                      {exam.active_sessions} aktif / {exam.submitted_sessions}{" "}
                      submit / {exam.enrolled_count} total
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex gap-2">
                        <Link href={`/lecturer/exams/${exam.id}`}>
                          <Button variant="secondary" size="sm">
                            Soal & Rubrik
                          </Button>
                        </Link>
                        <Link href={`/lecturer/monitoring?examId=${exam.id}`}>
                          <Button variant="outline" size="sm">
                            Monitor
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
