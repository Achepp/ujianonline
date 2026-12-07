"use client";

import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";

const ContourWavesCanvas = dynamic(
  () =>
    import("@/components/three/ContourWavesCanvas").then(
      (m) => m.ContourWavesCanvas
    ),
  { ssr: false }
);
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Button, StatePanel } from "@/components/ui/primitives";
import { formatDateTimeID } from "@/lib/utils";
import {
  ArrowUpDown,
  BookOpen,
  CalendarCheck,
  CalendarClock,
  CalendarX2,
  Clock,
  GraduationCap,
  LayoutGrid,
  List,
  Radio,
  Search,
  UserCheck,
} from "lucide-react";

interface CourseItem {
  id: string;
  course_name: string;
  course_code: string;
  description: string;
  lecturer_name: string;
  exam_status: "Ujian berlangsung" | "Ujian tersedia" | "Belum tersedia";
  next_exam: {
    id: string;
    title: string;
    start_time: string;
    end_time: string;
    duration_minutes: number;
    status: string;
  } | null;
  enrolled_count: number;
  exam_count: number;
}

type FilterKey = "all" | "ongoing" | "available" | "upcoming";

export default function LandingCourseSelectionPage() {
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [sortAsc, setSortAsc] = useState(true);

  const loadCourses = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/courses", { cache: "no-store" });
      if (!res.ok) throw new Error("Gagal memuat daftar mata kuliah.");
      const data = await res.json();
      setCourses(data.courses ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Terjadi kesalahan saat memuat data."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCourses();
  }, []);

  const filteredCourses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses
      .filter((c) => {
        if (filter === "ongoing" && c.exam_status !== "Ujian berlangsung")
          return false;
        if (filter === "available" && c.exam_status !== "Ujian tersedia")
          return false;
        if (filter === "upcoming" && c.exam_status !== "Belum tersedia")
          return false;
        if (!q) return true;
        return (
          c.course_name.toLowerCase().includes(q) ||
          c.course_code.toLowerCase().includes(q) ||
          c.lecturer_name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        sortAsc
          ? a.course_name.localeCompare(b.course_name)
          : b.course_name.localeCompare(a.course_name)
      );
  }, [courses, search, filter, sortAsc]);

  const filterMenu: Array<{ key: FilterKey; label: string; icon: React.ReactNode }> = [
    { key: "all", label: "Semua Mata Kuliah", icon: <BookOpen className="h-4 w-4" /> },
    { key: "ongoing", label: "Ujian Berlangsung", icon: <Radio className="h-4 w-4" /> },
    { key: "available", label: "Ujian Tersedia", icon: <Clock className="h-4 w-4" /> },
    { key: "upcoming", label: "Belum Tersedia", icon: <GraduationCap className="h-4 w-4" /> },
  ];

  const getCardTheme = (status: CourseItem["exam_status"]) => {
    if (status === "Ujian berlangsung") {
      return {
        accent: "#5B5CE6",
        textAccent: "#4344D6",
        progress: 0.72,
        ringLabel: "Aktif",
        icon: <CalendarCheck className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    if (status === "Ujian tersedia") {
      return {
        accent: "#17C983",
        textAccent: "#047857",
        progress: 0.45,
        ringLabel: "Siap",
        icon: <CalendarClock className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
      };
    }
    return {
      accent: "#5BB5E5",
      textAccent: "#0369A1",
      progress: 0.22,
      ringLabel: "Draft",
      icon: <CalendarX2 className="h-7 w-7 stroke-[1.75] text-[#111827]" />,
    };
  };

  const getStatusTone = (status: CourseItem["exam_status"]) => {
    if (status === "Ujian berlangsung") return "green" as const;
    if (status === "Ujian tersedia") return "indigo" as const;
    return "slate" as const;
  };

  return (
    <div className="relative h-dvh overflow-hidden bg-[#6877F6] p-3 sm:p-6 lg:p-10">
      <ContourWavesCanvas />

      {/* Outer translucent frame echoing reference screenshot */}
      <div className="relative z-10 mx-auto flex h-full max-w-[1360px] flex-col rounded-[34px] border border-white/40 bg-white/10 p-2 sm:p-3">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[26px] bg-white shadow-[0_24px_60px_-15px_rgba(29,42,135,0.34)] lg:flex-row">
          {/* Left Sidebar */}
          <aside className="flex shrink-0 flex-col justify-between border-b border-[#EDF0F7] px-5 py-4 lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r lg:py-8">
            <div>
              <div className="px-2">
                <BrandMark href="/" />
              </div>

              <nav
                aria-label="Filter mata kuliah"
                className="mt-7 flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:space-y-1.5 lg:overflow-visible lg:pb-0"
              >
                {filterMenu.map((item) => {
                  const active = filter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setFilter(item.key)}
                      className={`flex min-h-11 shrink-0 cursor-pointer items-center gap-3 rounded-full px-4 py-2.5 text-sm font-semibold transition-all ${
                        active
                          ? "bg-[#6675F7] text-white shadow-[0_10px_22px_-6px_rgba(102,117,247,0.55)]"
                          : "text-[#52607A] hover:bg-[#F3F5FD] hover:text-[#1E293B]"
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>

          {/* Right Main Area */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Top Bar */}
            <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8 sm:py-5">
              <div className="relative w-full min-w-0 sm:w-auto sm:min-w-[220px] sm:flex-1 sm:max-w-sm">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari mata kuliah, kode, atau dosen..."
                  className="h-11 w-full rounded-full border border-[#EDF0F7] bg-[#F8FAFE] pl-10 pr-4 text-sm text-[#1E293B] placeholder:text-[#7B879D] focus:border-[#6675F7] focus:bg-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link href="/login?role=lecturer">
                  <Button variant="primary" size="md">
                    <UserCheck className="h-4 w-4" />
                    <span>Portal Dosen</span>
                  </Button>
                </Link>
                <Link href="/login?role=student">
                  <Button variant="outline" size="md">
                    <span>Login Mahasiswa</span>
                  </Button>
                </Link>
              </div>
            </header>

            {/* Inner Soft Canvas */}
            <main className="relative flex min-h-0 flex-1 flex-col px-4 pb-5 sm:px-7 sm:pb-7">
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[24px] bg-[#F4F6FC] p-5 sm:p-7">
                {/* Header & View Controls */}
                <div className="flex shrink-0 flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-extrabold tracking-tight text-[#1E293B] sm:text-3xl">
                      Pilih Mata Kuliah
                    </h1>
                    <p className="mt-1 text-sm text-[#52607A]">
                      Total: <strong className="text-[#1E293B]">{filteredCourses.length}</strong> mata kuliah tersedia pada portal ujian
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSortAsc((prev) => !prev)}
                      className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-semibold text-[#1E293B] shadow-xs hover:bg-[#EEF0FF]"
                    >
                      <span>Nama</span>
                      <ArrowUpDown className="h-3.5 w-3.5 text-[#52607A]" />
                    </button>
                    <button
                      type="button"
                      aria-label="Tampilan daftar"
                      onClick={() => setViewMode("list")}
                      className={`inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                        viewMode === "list"
                          ? "bg-[#6675F7] text-white shadow-sm"
                          : "bg-white text-[#52607A] hover:bg-[#EEF0FF]"
                      }`}
                    >
                      <List className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Tampilan grid"
                      onClick={() => setViewMode("grid")}
                      className={`inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                        viewMode === "grid"
                          ? "bg-[#6675F7] text-white shadow-sm"
                          : "bg-white text-[#52607A] hover:bg-[#EEF0FF]"
                      }`}
                    >
                      <LayoutGrid className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Course Content */}
                <div className="course-scroll mt-6 min-h-0 flex-1 overflow-y-auto pt-1 pr-2 pb-3 pl-1">
                  {loading ? (
                    <StatePanel
                      variant="loading"
                      title="Memuat daftar mata kuliah"
                      message="Sedang mengambil jadwal ujian terbaru dari server."
                    />
                  ) : error ? (
                    <StatePanel
                      variant="error"
                      title="Gagal memuat mata kuliah"
                      message={error}
                      action={
                        <Button variant="primary" onClick={loadCourses}>
                          Coba Lagi
                        </Button>
                      }
                    />
                  ) : filteredCourses.length === 0 ? (
                    <StatePanel
                      variant="empty"
                      title="Tidak ada mata kuliah yang cocok"
                      message="Ubah kata kunci pencarian atau pilih filter kategori lainnya."
                      action={
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setSearch("");
                            setFilter("all");
                          }}
                        >
                          Reset Filter
                        </Button>
                      }
                    />
                  ) : viewMode === "grid" ? (
                    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                      {filteredCourses.map((course) => {
                        const theme = getCardTheme(course.exam_status);
                        const radius = 24;
                        const circumference = 2 * Math.PI * radius;
                        const dashOffset = circumference * (1 - theme.progress);
                        const angleRad = (theme.progress * 360 - 90) * (Math.PI / 180);
                        const dotX = 30 + radius * Math.cos(angleRad);
                        const dotY = 30 + radius * Math.sin(angleRad);

                        return (
                          <Link
                            key={course.id}
                            href={`/login?role=student&courseId=${course.id}`}
                            className="group relative flex flex-col justify-between overflow-hidden rounded-[26px] border border-white bg-gradient-to-b from-white to-[#F9FAFF] p-6 pr-8 shadow-[0_14px_34px_-18px_rgba(30,41,59,0.18),0_3px_0_0_#E4E8F8] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_20px_42px_-16px_rgba(91,92,230,0.28),0_3px_0_0_#D8DDF5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6675F7]"
                          >
                            {/* Sculpted right-edge status pull-tab matching reference design */}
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

                            {/* Top Row: Crisp Outline Icon + Circular Metric Ring */}
                            <div className="flex items-start justify-between gap-4">
                              <div className="pt-1">{theme.icon}</div>

                              <div
                                className="relative flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-full bg-[#F5F7FE]"
                                aria-label={`Status ${course.exam_status}`}
                              >
                                <svg
                                  viewBox="0 0 60 60"
                                  className="h-[60px] w-[60px]"
                                >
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
                                  {course.next_exam
                                    ? `${course.next_exam.duration_minutes}m`
                                    : theme.ringLabel}
                                </span>
                              </div>
                            </div>

                            {/* Middle Content: Eyebrow Status, Bold Course Title, Dual Metric */}
                            <div className="mt-4">
                              <p className="text-[13px] font-medium text-[#64748B]">
                                {course.course_code} · {course.exam_status}
                              </p>

                              <h2 className="mt-1 text-xl font-extrabold leading-snug tracking-tight text-[#111827] transition-colors group-hover:text-[#4352D8]">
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
                            </div>

                            {/* Bottom Metadata Line */}
                            <div className="mt-3.5 border-t border-[#EFF2FA] pt-3">
                              <p className="truncate text-xs font-medium text-[#64748B]">
                                {course.lecturer_name}
                              </p>
                              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#64748B]">
                                <span className="truncate">
                                  {course.next_exam
                                    ? formatDateTimeID(course.next_exam.start_time)
                                    : "Jadwal belum ditentukan"}
                                </span>
                                <span
                                  className="shrink-0 font-bold transition-transform group-hover:translate-x-0.5"
                                  style={{ color: theme.textAccent }}
                                >
                                  Masuk
                                </span>
                              </div>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-[#ECEFF7] bg-white">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead className="border-b border-[#EDF0F7] bg-[#F8FAFE] text-xs font-bold text-[#52607A]">
                          <tr>
                            <th className="px-5 py-3.5">Mata Kuliah</th>
                            <th className="px-5 py-3.5">Dosen Pengampu</th>
                            <th className="px-5 py-3.5">Jadwal Ujian</th>
                            <th className="px-5 py-3.5">Status</th>
                            <th className="px-5 py-3.5 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F4FA]">
                          {filteredCourses.map((course) => (
                            <tr key={course.id} className="hover:bg-[#FAFBFD]">
                              <td className="px-5 py-4">
                                <p className="font-bold text-[#1E293B]">
                                  {course.course_name}
                                </p>
                                <p className="text-xs text-[#52607A]">
                                  {course.course_code}
                                </p>
                              </td>
                              <td className="px-5 py-4 text-[#1E293B]">
                                {course.lecturer_name}
                              </td>
                              <td className="px-5 py-4 text-xs text-[#52607A]">
                                {course.next_exam
                                  ? formatDateTimeID(course.next_exam.start_time)
                                  : "Belum dijadwalkan"}
                              </td>
                              <td className="px-5 py-4">
                                <StatusBadge tone={getStatusTone(course.exam_status)}>
                                  {course.exam_status}
                                </StatusBadge>
                              </td>
                              <td className="px-5 py-4 text-right">
                                <Link
                                  href={`/login?role=student&courseId=${course.id}`}
                                >
                                  <Button variant="secondary" size="sm">
                                    Pilih
                                  </Button>
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}
