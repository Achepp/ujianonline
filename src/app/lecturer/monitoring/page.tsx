"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Navigation,
  RefreshCw,
  RotateCcw,
  Send,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Modal } from "@/components/ui/Modal";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import { isSyntheticStudentEmail } from "@/lib/student-identity";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { formatDurationSeconds, formatTimeID } from "@/lib/utils";

interface ActivityEntry {
  id: string;
  activity_type: string;
  activity_details: Record<string, unknown>;
  occurred_at: string;
  severity: "low" | "medium" | "high";
  student_name?: string;
  student_number?: string;
}

interface StudentNotificationEntry {
  id: string;
  exam_id: string;
  student_id: string;
  sender_id: string;
  sender_name: string;
  message: string;
  created_at: string;
  read_at: string | null;
}

interface MonitoredStudent {
  student_id: string;
  full_name: string;
  email: string;
  student_number: string;
  avatar_url?: string | null;
  session_id: string | null;
  status: string;
  connection_status?: "online" | "inactive" | "offline" | "submitted";
  progress: number;
  answered_count: number;
  total_questions: number;
  current_question_order: number;
  started_at: string | null;
  expires_at: string | null;
  submitted_at: string | null;
  last_active_at: string | null;
  last_saved_at: string | null;
  remaining_seconds: number;
  activity_count: number;
  high_severity_count: number;
  activities: ActivityEntry[];
  notifications: StudentNotificationEntry[];
}

interface MonitoringResponse {
  exams: Array<{ id: string; title: string; status: string; course_name: string }>;
  selectedExam: {
    id: string;
    title: string;
    status: string;
    duration_minutes: number;
    course_name: string;
    course_code: string;
  } | null;
  summary: {
    total_enrolled: number;
    in_progress: number;
    submitted: number;
    not_started: number;
    needs_review: number;
    total_activities: number;
    average_progress: number;
  };
  students: MonitoredStudent[];
  recent_alerts: ActivityEntry[];
  server_time: string;
}

const activityLabels: Record<string, string> = {
  copy_detected: "Copy terdeteksi",
  paste_detected: "Paste terdeteksi",
  cut_detected: "Cut terdeteksi",
  context_menu: "Klik kanan / context menu",
  drag_drop: "Drag & drop teks",
  tab_switched: "Perpindahan tab",
  window_blur: "Meninggalkan jendela ujian",
  fullscreen_exited: "Keluar dari layar penuh",
};

const formatActivityDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
};

function getMonitoringStatusRank(status: string): number {
  const normalized = status.toLowerCase();
  if (normalized === "submitted" || normalized === "time_expired") return 0;
  if (normalized === "active" || normalized === "in_progress") return 1;
  if (normalized === "inactive") return 2;
  return 3;
}

function getTimeMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export default function LiveMonitoringPage() {
  const [data, setData] = useState<MonitoringResponse | null>(null);
  const [lecturerName, setLecturerName] = useState("Dosen");
  const [lecturerAvatar, setLecturerAvatar] = useState<string | null>(null);
  const [examId, setExamId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
    null
  );
  const [expandedActivityId, setExpandedActivityId] = useState<string | null>(
    null
  );
  const [page, setPage] = useState(1);
  const [messageText, setMessageText] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [messageFeedback, setMessageFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [reopenExtraMinutes, setReopenExtraMinutes] = useState(0);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenConfirming, setReopenConfirming] = useState(false);
  const [reopeningSession, setReopeningSession] = useState(false);
  const [reopenFeedback, setReopenFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const inFlightRef = useRef(false);
  const pendingSilentRefreshRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const realtimeTimerRef = useRef<number | null>(null);

  const selectedStudent =
    data?.students.find((s) => s.student_id === selectedStudentId) ?? null;

  const quickMessageTemplates = [
    "Harap tetap fokus pada halaman ujian.",
    "Mohon tidak berpindah tab atau keluar dari mode layar penuh.",
    "Pastikan seluruh jawaban tersimpan sebelum waktu ujian berakhir.",
  ];

  const fetchMonitoring = useCallback(
    async (targetExamId?: string, silent = false) => {
      if (silent && document.hidden) return;
      if (silent && inFlightRef.current) {
        pendingSilentRefreshRef.current = true;
        return;
      }
      inFlightRef.current = true;
      if (!silent) setLoading(true);

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const params = new URLSearchParams({ limit: "100" });
        if (targetExamId) params.set("examId", targetExamId);
        const res = await fetch(`/api/lecturer/monitoring?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok) {
          setError(json.error ?? "Gagal memuat data monitoring.");
          return;
        }
        setData(json);
        setError(null);
        if (!targetExamId && json.selectedExam?.id) {
          setExamId(json.selectedExam.id);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError("Koneksi monitoring terputus. Mencoba menyambung ulang...");
      } finally {
        inFlightRef.current = false;
        if (!silent) setLoading(false);
        if (pendingSilentRefreshRef.current && !document.hidden) {
          pendingSilentRefreshRef.current = false;
          window.setTimeout(() => {
            void fetchMonitoring(targetExamId, true);
          }, 0);
        }
      }
    },
    []
  );

  const handleManualSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      await Promise.all([
        fetchMonitoring(examId || undefined, false),
        new Promise((resolve) => window.setTimeout(resolve, 450)),
      ]);
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j.user?.full_name) setLecturerName(j.user.full_name);
        if (j.user) setLecturerAvatar(j.user.avatar_url ?? null);
      })
      .catch(() => {});
  }, []);

  // Adaptive 8s polling (paused while tab hidden) + selective Supabase Realtime triggers
  useEffect(() => {
    fetchMonitoring(examId || undefined, false);
    const interval = window.setInterval(() => {
      fetchMonitoring(examId || undefined, true);
    }, 8000);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        fetchMonitoring(examId || undefined, true);
      }
    };
    const onWindowFocus = () => {
      if (!document.hidden) {
        fetchMonitoring(examId || undefined, true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onWindowFocus);

    let channel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>["channel"]> | null =
      null;
    let supabaseClient: ReturnType<typeof createSupabaseBrowserClient> | null = null;

    if (examId && isSupabaseConfigured()) {
      try {
        supabaseClient = createSupabaseBrowserClient();
        const triggerSilentRefresh = () => {
          if (document.hidden || realtimeTimerRef.current) return;
          realtimeTimerRef.current = window.setTimeout(() => {
            realtimeTimerRef.current = null;
            fetchMonitoring(examId, true);
          }, 400);
        };

        channel = supabaseClient
          .channel(`monitoring-${examId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "exam_sessions",
              filter: `exam_id=eq.${examId}`,
            },
            triggerSilentRefresh
          )
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "activity_logs",
            },
            triggerSilentRefresh
          )
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "users",
            },
            triggerSilentRefresh
          )
          .subscribe();
      } catch {
        // Fallback polling continues seamlessly
      }
    }

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onWindowFocus);
      if (realtimeTimerRef.current) {
        window.clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (supabaseClient && channel) {
        void supabaseClient.removeChannel(channel);
      }
    };
  }, [examId, fetchMonitoring]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.students ?? [])
      .filter((s) => {
        if (!q) return true;
        return (
          s.full_name.toLowerCase().includes(q) ||
          s.student_number.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rankDiff =
          getMonitoringStatusRank(a.status) - getMonitoringStatusRank(b.status);
        if (rankDiff !== 0) return rankDiff;

        const rank = getMonitoringStatusRank(a.status);
        if (rank === 0) {
          const submittedDiff =
            getTimeMs(b.submitted_at) - getTimeMs(a.submitted_at);
          if (submittedDiff !== 0) return submittedDiff;
        } else if (rank === 1 || rank === 2) {
          const activeDiff =
            getTimeMs(b.last_active_at) - getTimeMs(a.last_active_at);
          if (activeDiff !== 0) return activeDiff;
        }

        return a.full_name.localeCompare(b.full_name, "id", {
          sensitivity: "base",
        });
      });
  }, [data?.students, search]);

  const PAGE_SIZE = 25;
  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedStudents = useMemo(
    () =>
      filteredStudents.slice(
        (safePage - 1) * PAGE_SIZE,
        safePage * PAGE_SIZE
      ),
    [filteredStudents, safePage]
  );

  useEffect(() => {
    setPage(1);
  }, [search, examId]);

  const getStudentCardStyle = (s: MonitoredStudent) => {
    if (s.status === "submitted" || s.status === "time_expired") {
      return {
        bg: "bg-[#EEF1FF]",
        avatarBg: "bg-[#6675F7]",
        barBg: "bg-[#6675F7]",
        statusLabel: "Submitted",
        dotBg: "bg-[#6675F7]",
        pillClass: "bg-white/90 text-[#4352D8]",
      };
    }
    if (s.status === "active" || s.status === "in_progress") {
      return {
        bg: "bg-[#E6F4F1]",
        avatarBg: "bg-[#18A985]",
        barBg: "bg-[#18A985]",
        statusLabel: "Online",
        dotBg: "bg-emerald-500",
        pillClass: "bg-white/90 text-emerald-700",
      };
    }
    if (s.status === "inactive") {
      return {
        bg: "bg-[#FFF3E6]",
        avatarBg: "bg-[#E08A3C]",
        barBg: "bg-[#E08A3C]",
        statusLabel: "Inactive",
        dotBg: "bg-amber-500",
        pillClass: "bg-white/90 text-amber-800",
      };
    }
    return {
      bg: "bg-[#F6F6F8]",
      avatarBg: "bg-[#7A87A1]",
      barBg: "bg-[#94A3B8]",
      statusLabel: "Belum Mulai",
      dotBg: "bg-slate-400",
      pillClass: "bg-white/90 text-[#64748B]",
    };
  };

  const handleOpenStudentModal = (studentId: string) => {
    const student = data?.students.find((s) => s.student_id === studentId);
    const expiresMs = student?.expires_at
      ? new Date(student.expires_at).getTime()
      : NaN;
    const isExpiredOrNoTimeLeft =
      !Number.isFinite(expiresMs) ||
      expiresMs <= Date.now() ||
      student?.status === "time_expired";

    setSelectedStudentId(studentId);
    setExpandedActivityId(null);
    setMessageText("");
    setMessageFeedback(null);
    setReopenExtraMinutes(isExpiredOrNoTimeLeft ? 15 : 0);
    setReopenReason("");
    setReopenConfirming(false);
    setReopenFeedback(null);
  };

  const handleCloseStudentModal = () => {
    setSelectedStudentId(null);
    setExpandedActivityId(null);
    setMessageText("");
    setMessageFeedback(null);
    setReopenExtraMinutes(0);
    setReopenReason("");
    setReopenConfirming(false);
    setReopenFeedback(null);
  };

  const handleReopenSession = async () => {
    if (!selectedStudent?.session_id || reopeningSession) return;
    setReopeningSession(true);
    setReopenFeedback(null);

    try {
      const res = await fetch("/api/lecturer/monitoring/reopen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: selectedStudent.session_id,
          extra_minutes: reopenExtraMinutes,
          reason: reopenReason.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReopenFeedback({
          type: "error",
          text: json.error ?? "Gagal membuka ulang sesi ujian.",
        });
        return;
      }

      setReopenConfirming(false);
      setReopenReason("");
      setReopenFeedback({
        type: "success",
        text: `Sesi ujian ${selectedStudent.full_name} berhasil dibuka ulang${
          reopenExtraMinutes > 0
            ? ` (+${reopenExtraMinutes} menit)`
            : ""
        }. Mahasiswa dapat melanjutkan pengerjaan.`,
      });
      fetchMonitoring(examId || undefined, true);
    } catch {
      setReopenFeedback({
        type: "error",
        text: "Koneksi gagal. Tidak dapat membuka ulang sesi ujian.",
      });
    } finally {
      setReopeningSession(false);
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || !data?.selectedExam?.id) return;
    const trimmed = messageText.trim();
    if (!trimmed) {
      setMessageFeedback({
        type: "error",
        text: "Tulis pesan notifikasi terlebih dahulu.",
      });
      return;
    }

    setSendingMessage(true);
    setMessageFeedback(null);
    try {
      const res = await fetch("/api/lecturer/monitoring/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exam_id: data.selectedExam.id,
          student_id: selectedStudent.student_id,
          message: trimmed,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMessageFeedback({
          type: "error",
          text: json.error ?? "Gagal mengirim notifikasi.",
        });
        return;
      }
      setMessageText("");
      setMessageFeedback({
        type: "success",
        text: `Notifikasi berhasil dikirim ke ${selectedStudent.full_name}.`,
      });
      fetchMonitoring(examId || undefined, true);
    } catch {
      setMessageFeedback({
        type: "error",
        text: "Koneksi gagal. Tidak dapat mengirim notifikasi.",
      });
    } finally {
      setSendingMessage(false);
    }
  };

  const renderStatus = (status: string) => {
    if (status === "active" || status === "in_progress") {
      return <StatusBadge tone="green">Online</StatusBadge>;
    }
    if (status === "submitted" || status === "time_expired") {
      return <StatusBadge tone="indigo">Submitted</StatusBadge>;
    }
    if (status === "inactive") {
      return <StatusBadge tone="amber">Inactive</StatusBadge>;
    }
    return <StatusBadge tone="slate">Belum Mulai</StatusBadge>;
  };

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
      searchPlaceholder="Cari nama atau NIM mahasiswa..."
      lockViewport
      topAction={
        <button
          type="button"
          onClick={handleManualSync}
          disabled={syncing}
          aria-busy={syncing}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#EEF0FF] px-4 text-sm font-semibold text-[#4352D8] transition-colors hover:bg-[#E1E5FF] disabled:cursor-wait disabled:opacity-75"
        >
          <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
          <span>{syncing ? "Menyinkronkan..." : "Sinkronkan"}</span>
        </button>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1E293B]">
            Live Monitoring Ujian
          </h1>
          <p className="mt-1 text-sm text-[#52607A]">
            Pembaruan otomatis setiap 8 detik + realtime. Sinkron terakhir:{" "}
            {data?.server_time ? formatTimeID(data.server_time) : "-"}
          </p>
        </div>

        {data && data.exams.length > 0 && (
          <select
            aria-label="Pilih ujian yang dipantau"
            value={examId}
            onChange={(e) => setExamId(e.target.value)}
            className="h-11 w-full max-w-full min-w-0 truncate rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-[#1E293B] sm:w-auto sm:max-w-xs"
          >
            {data.exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title} ({ex.course_name})
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="mt-6 rounded-2xl bg-white p-10 text-center text-sm text-[#52607A]">
          Memuat data monitoring real-time...
        </div>
      ) : data ? (
        <div className="mt-6 space-y-6">
          {/* Summary Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "Terdaftar", value: data.summary.total_enrolled, tone: "text-[#1E293B]" },
              { label: "Mengerjakan", value: data.summary.in_progress, tone: "text-emerald-700" },
              { label: "Dikumpulkan", value: data.summary.submitted, tone: "text-[#4352D8]" },
              { label: "Belum Mulai", value: data.summary.not_started, tone: "text-[#52607A]" },
              { label: "Perlu Ditinjau", value: data.summary.needs_review, tone: "text-amber-700" },
              {
                label: "Rata-rata Progres",
                value: `${data.summary.average_progress}%`,
                tone: "text-[#1E293B]",
              },
            ].map((m) => (
              <div
                key={m.label}
                className="rounded-2xl bg-white p-4 shadow-[0_4px_16px_-12px_rgba(30,41,59,0.2)]"
              >
                <p className="text-xs font-medium text-[#52607A]">{m.label}</p>
                <p className={`mt-1 text-2xl font-extrabold ${m.tone}`}>
                  {m.value}
                </p>
              </div>
            ))}
          </div>

          {/* Student Monitoring Grid */}
          <div className="rounded-2xl bg-white p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-bold text-[#1E293B]">
                <Users className="h-4 w-4 text-[#6675F7]" />
                <span>Daftar Peserta Ujian ({filteredStudents.length})</span>
              </h2>
              <span className="text-xs text-[#52607A]">
                Klik peserta untuk detail timeline
              </span>
            </div>

            {filteredStudents.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#52607A]">
                Tidak ada peserta yang sesuai dengan pencarian.
              </p>
            ) : (
              <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {pagedStudents.map((s) => {
                  const style = getStudentCardStyle(s);

                  return (
                    <article
                      key={s.student_id}
                      className={`flex flex-col items-center justify-between rounded-[28px] p-6 text-center transition-transform duration-200 hover:-translate-y-0.5 ${style.bg}`}
                    >
                      <div className="w-full">
                        {/* Centered Circular Avatar (photo or status-colored initials) */}
                        <div className="flex justify-center">
                          <UserAvatar
                            name={s.full_name}
                            avatarUrl={s.avatar_url}
                            size="lg"
                            className={`h-20 w-20 text-xl font-extrabold shadow-sm ring-4 ring-white/80 ${style.avatarBg}`}
                          />
                        </div>

                        {/* Student Name & Subtitle */}
                        <h3 className="mt-4 truncate text-base font-extrabold text-[#1E293B]">
                          {s.full_name}
                        </h3>
                        <p className="mt-1 truncate text-xs font-medium text-[#64748B]">
                          NIM {s.student_number}
                        </p>

                        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-2xs ${style.pillClass}`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${style.dotBg} ${
                                style.statusLabel === "Online" ? "animate-pulse" : ""
                              }`}
                            />
                            {style.statusLabel}
                          </span>
                          {s.high_severity_count > 0 && (
                            <span className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-bold text-[#C2410C]">
                              Perlu Ditinjau
                            </span>
                          )}
                        </div>

                        {/* Progress & Activity Metric Line */}
                        <div className="mt-3 flex items-center justify-center gap-1.5 text-xs font-semibold text-[#52607A]">
                          <Navigation className="h-3.5 w-3.5 text-[#64748B]" />
                          <span>{s.progress}% progres</span>
                          {s.activity_count > 0 && (
                            <span
                              className={
                                s.high_severity_count > 0
                                  ? "font-bold text-rose-700"
                                  : "font-bold text-amber-700"
                              }
                            >
                              · {s.activity_count} kejadian
                            </span>
                          )}
                        </div>

                        <p className="mt-1 text-[11px] text-[#64748B]">
                          {s.last_saved_at
                            ? `Autosave ${formatTimeID(s.last_saved_at)}`
                            : s.last_active_at
                              ? `Aktif ${formatTimeID(s.last_active_at)}`
                              : "Belum ada aktivitas"}
                        </p>

                        {/* Compact Progress Bar */}
                        <div className="mx-auto mt-2.5 h-1.5 w-28 overflow-hidden rounded-full bg-white/80">
                          <div
                            className={`h-full rounded-full transition-all ${style.barBg}`}
                            style={{ width: `${s.progress}%` }}
                          />
                        </div>
                      </div>

                      {/* Crisp White Rounded CTA Button */}
                      <button
                        type="button"
                        onClick={() => handleOpenStudentModal(s.student_id)}
                        className="mt-5 flex min-h-11 w-full cursor-pointer items-center justify-center rounded-2xl bg-white px-4 text-sm font-bold text-[#1E293B] shadow-[0_6px_16px_-8px_rgba(30,41,59,0.18)] transition-colors hover:bg-[#1E293B] hover:text-white"
                      >
                        Tinjau
                      </button>
                    </article>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-[#52607A]">
                  <span>
                    Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
                    {Math.min(safePage * PAGE_SIZE, filteredStudents.length)}{" "}
                    dari {filteredStudents.length} peserta
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border border-slate-200 px-3 font-semibold text-[#1E293B] hover:bg-[#F3F5FD] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Sebelumnya</span>
                    </button>
                    <span className="font-bold text-[#1E293B]">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setPage((p) => Math.min(totalPages, p + 1))
                      }
                      className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border border-slate-200 px-3 font-semibold text-[#1E293B] hover:bg-[#F3F5FD] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <span>Berikutnya</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
              </>
            )}
          </div>
        </div>
      ) : null}

      {/* Student Monitoring Detail Modal */}
      <Modal
        open={Boolean(selectedStudent)}
        onClose={handleCloseStudentModal}
        title={selectedStudent?.full_name ?? "Detail Mahasiswa"}
        subtitle={
          selectedStudent
            ? isSyntheticStudentEmail(selectedStudent.email)
              ? `NIM ${selectedStudent.student_number}`
              : `NIM ${selectedStudent.student_number} · ${selectedStudent.email}`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {selectedStudent && (
          <div className="space-y-5">
            <div className="flex items-center gap-3 rounded-2xl bg-[#F4F6FC] p-3.5">
              <UserAvatar
                name={selectedStudent.full_name}
                avatarUrl={selectedStudent.avatar_url}
                size="md"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#1E293B]">
                  {selectedStudent.full_name}
                </p>
                <p className="truncate text-xs text-[#52607A]">
                  {isSyntheticStudentEmail(selectedStudent.email)
                    ? `NIM ${selectedStudent.student_number}`
                    : `NIM ${selectedStudent.student_number} · ${selectedStudent.email}`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[#F4F6FC] p-3">
                <p className="text-[11px] text-[#52607A]">Status</p>
                <div className="mt-1">{renderStatus(selectedStudent.status)}</div>
              </div>
              <div className="rounded-xl bg-[#F4F6FC] p-3">
                <p className="text-[11px] text-[#52607A]">Sisa Waktu</p>
                <p className="mt-1 flex items-center gap-1 text-sm font-bold text-[#1E293B]">
                  <Clock className="h-3.5 w-3.5 text-[#6675F7]" />
                  {formatDurationSeconds(selectedStudent.remaining_seconds)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F4F6FC] p-3">
                <p className="text-[11px] text-[#52607A]">Soal Aktif</p>
                <p className="mt-1 text-sm font-bold text-[#1E293B]">
                  {selectedStudent.current_question_order > 0
                    ? `Soal #${selectedStudent.current_question_order}`
                    : "-"}
                </p>
              </div>
              <div className="rounded-xl bg-[#F4F6FC] p-3">
                <p className="text-[11px] text-[#52607A]">Autosave Terakhir</p>
                <p className="mt-1 text-xs font-bold text-[#1E293B]">
                  {formatTimeID(selectedStudent.last_saved_at)}
                </p>
              </div>
            </div>

            {/* Session Reopen Control (for submitted / expired students) */}
            {selectedStudent.session_id &&
              (selectedStudent.status === "submitted" ||
                selectedStudent.status === "time_expired") && (() => {
                const examIsActive =
                  data?.selectedExam?.status === "published" ||
                  data?.selectedExam?.status === "ongoing";
                const expiresMs = selectedStudent.expires_at
                  ? new Date(selectedStudent.expires_at).getTime()
                  : NaN;
                const hasRemainingOriginalTime =
                  Number.isFinite(expiresMs) && expiresMs > Date.now();
                const originalRemainingSeconds = hasRemainingOriginalTime
                  ? Math.max(0, Math.floor((expiresMs - Date.now()) / 1000))
                  : 0;
                const needsExtraTime =
                  !hasRemainingOriginalTime && reopenExtraMinutes <= 0;

                return (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-bold text-[#1E293B]">
                          <RotateCcw className="h-4 w-4 text-amber-700" />
                          <span>Buka Ulang Sesi Ujian</span>
                        </h3>
                        <p className="mt-0.5 text-xs text-[#52607A]">
                          Gunakan fitur ini jika mahasiswa terlanjur menekan
                          Kumpulkan sebelum selesai mengerjakan.
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          selectedStudent.answered_count === 0
                            ? "bg-rose-100 text-rose-700"
                            : "bg-white text-[#1E293B]"
                        }`}
                      >
                        Jawaban terisi: {selectedStudent.answered_count}/
                        {selectedStudent.total_questions} soal
                      </span>
                    </div>

                    <div className="mt-3 rounded-xl bg-white/85 px-3 py-2 text-xs text-[#475569]">
                      {hasRemainingOriginalTime ? (
                        <span>
                          Sisa waktu awal masih tersisa{" "}
                          <strong className="text-[#1E293B]">
                            {formatDurationSeconds(originalRemainingSeconds)}
                          </strong>
                          .
                        </span>
                      ) : (
                        <span className="font-semibold text-amber-800">
                          Batas waktu sesi awal telah berakhir. Tambahkan waktu
                          (minimal 1 menit) agar mahasiswa dapat melanjutkan.
                        </span>
                      )}
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-bold text-[#52607A]">
                          Tambahan Waktu (Menit)
                        </label>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {(hasRemainingOriginalTime
                            ? [0, 10, 15, 30]
                            : [10, 15, 30]
                          ).map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => {
                                setReopenExtraMinutes(mins);
                                setReopenFeedback(null);
                              }}
                              className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                                reopenExtraMinutes === mins
                                  ? "bg-[#6675F7] text-white"
                                  : "border border-amber-200 bg-white text-[#1E293B] hover:bg-amber-100/60"
                              }`}
                            >
                              {mins === 0 ? "0 mnt" : `+${mins} mnt`}
                            </button>
                          ))}
                          <input
                            type="number"
                            min={hasRemainingOriginalTime ? 0 : 1}
                            max={180}
                            value={reopenExtraMinutes}
                            onChange={(e) => {
                              const val = Number.parseInt(e.target.value, 10);
                              setReopenExtraMinutes(
                                Number.isFinite(val)
                                  ? Math.min(180, Math.max(0, val))
                                  : 0
                              );
                              setReopenFeedback(null);
                            }}
                            aria-label="Tambahan waktu dalam menit"
                            className="h-7 w-16 rounded-lg border border-amber-200 bg-white px-2 text-xs font-bold text-[#1E293B] focus:border-[#6675F7] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-[#52607A]">
                          Catatan / Alasan (Opsional)
                        </label>
                        <input
                          type="text"
                          maxLength={300}
                          value={reopenReason}
                          onChange={(e) => setReopenReason(e.target.value)}
                          placeholder="Contoh: Terkumpul tidak sengaja"
                          className="mt-1.5 h-8 w-full rounded-xl border border-amber-200 bg-white px-3 text-xs text-[#1E293B] placeholder:text-[#94A3B8] focus:border-[#6675F7] focus:outline-none"
                        />
                      </div>
                    </div>

                    {!examIsActive && (
                      <p className="mt-2.5 text-xs font-semibold text-rose-700">
                        Ujian harus berstatus aktif (published/ongoing) untuk
                        membuka ulang sesi mahasiswa.
                      </p>
                    )}

                    <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
                      {reopenConfirming ? (
                        <>
                          <button
                            type="button"
                            disabled={reopeningSession}
                            onClick={() => setReopenConfirming(false)}
                            className="min-h-9 cursor-pointer rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#52607A] hover:bg-slate-50"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={
                              reopeningSession ||
                              !examIsActive ||
                              needsExtraTime
                            }
                            onClick={handleReopenSession}
                            className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>
                              {reopeningSession
                                ? "Membuka Ulang..."
                                : "Konfirmasi Buka Ulang"}
                            </span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={!examIsActive || needsExtraTime}
                          onClick={() => {
                            setReopenFeedback(null);
                            setReopenConfirming(true);
                          }}
                          className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Buka Ulang Sesi</span>
                        </button>
                      )}
                    </div>

                    {reopenFeedback && (
                      <p
                        className={`mt-2.5 text-xs font-semibold ${
                          reopenFeedback.type === "success"
                            ? "text-emerald-700"
                            : "text-rose-700"
                        }`}
                      >
                        {reopenFeedback.text}
                      </p>
                    )}
                  </div>
                );
              })()}

            {/* Real-Time Notification Composer */}
            <form
              onSubmit={handleSendNotification}
              className="rounded-2xl border border-[#E3E8FF] bg-[#F8F9FF] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#1E293B]">
                  <Bell className="h-4 w-4 text-[#6675F7]" />
                  <span>Kirim Notifikasi Pesan Real-Time</span>
                </h3>
                <span className="text-[11px] font-medium text-[#52607A]">
                  Muncul sebagai pop-up di layar mahasiswa
                </span>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {quickMessageTemplates.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    onClick={() => {
                      setMessageText(tpl);
                      setMessageFeedback(null);
                    }}
                    className="cursor-pointer rounded-full border border-[#DCE2FF] bg-white px-3 py-1 text-[11px] font-semibold text-[#4352D8] transition-colors hover:bg-[#EEF0FF]"
                  >
                    {tpl}
                  </button>
                ))}
              </div>

              <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-end">
                <textarea
                  rows={2}
                  maxLength={500}
                  value={messageText}
                  onChange={(e) => {
                    setMessageText(e.target.value);
                    if (messageFeedback) setMessageFeedback(null);
                  }}
                  placeholder={`Tulis pesan pengawas untuk ${selectedStudent.full_name}...`}
                  className="w-full flex-1 resize-none rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-[#1E293B] placeholder:text-[#7A87A1] focus:border-[#6675F7] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sendingMessage || !messageText.trim()}
                  className="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#6675F7] px-4 text-sm font-bold text-white shadow-[0_8px_20px_-8px_rgba(102,117,247,0.75)] transition-colors hover:bg-[#5363EA] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>{sendingMessage ? "Mengirim..." : "Kirim"}</span>
                </button>
              </div>

              {messageFeedback && (
                <p
                  className={`mt-2.5 text-xs font-semibold ${
                    messageFeedback.type === "success"
                      ? "text-emerald-700"
                      : "text-rose-600"
                  }`}
                >
                  {messageFeedback.text}
                </p>
              )}

              {selectedStudent.notifications &&
                selectedStudent.notifications.length > 0 && (
                  <div className="mt-3.5 border-t border-[#E6EBFA] pt-3">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
                      Riwayat Pesan Terkirim ({selectedStudent.notifications.length})
                    </p>
                    <div className="mt-2 max-h-36 space-y-2 overflow-y-auto pr-1">
                      {selectedStudent.notifications.map((ntf) => (
                        <div
                          key={ntf.id}
                          className="flex items-start justify-between gap-3 rounded-xl bg-white px-3 py-2 text-xs shadow-2xs"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-[#1E293B]">
                              {ntf.message}
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#64748B]">
                              {formatTimeID(ntf.created_at)}
                            </p>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              ntf.read_at
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            {ntf.read_at && <CheckCheck className="h-3 w-3" />}
                            {ntf.read_at ? "Dibaca" : "Terkirim"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </form>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#1E293B]">
                  <AlertTriangle className="h-4 w-4 text-[#F26419]" />
                  <span>
                    Timeline Aktivitas ({selectedStudent.activities.length})
                  </span>
                </h3>
                {selectedStudent.activities.length > 0 && (
                  <div className="flex items-center gap-3 text-[11px] font-medium text-[#64748B]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#BA00B5]" />
                      Rendah
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#F26419]" />
                      Sedang
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full border-2 border-[#F26419] bg-white" />
                      Tinggi
                    </span>
                  </div>
                )}
              </div>

              {selectedStudent.activities.length === 0 ? (
                <div className="mt-3 rounded-[24px] border border-slate-100 bg-[#F8FAFE] p-6 text-center text-sm text-[#52607A]">
                  Tidak ada aktivitas mencurigakan yang tercatat.
                </div>
              ) : (
                <div className="relative mt-3 pb-2.5">
                  {/* Subtle stacked card base echoing reference design */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-5 bottom-0 h-7 rounded-b-[24px] border border-slate-100 bg-white/95 shadow-[0_12px_28px_-10px_rgba(15,23,42,0.14)]"
                  />

                  <div className="relative rounded-[26px] border border-slate-100/90 bg-white px-5 py-5 shadow-[0_16px_38px_-16px_rgba(15,23,42,0.14)]">
                    <div className="relative">
                      {selectedStudent.activities.length > 1 && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute top-5 bottom-5 left-[18px] w-[5px] -translate-x-1/2 rounded-full bg-gradient-to-b from-[#BA00B5] via-[#D92B7A] to-[#F26419]"
                        />
                      )}

                      <ul className="space-y-4">
                        {selectedStudent.activities.map((a) => {
                          const isExpanded = expandedActivityId === a.id;
                          const detailEntries = Object.entries(
                            a.activity_details ?? {}
                          ).filter(
                            ([, val]) =>
                              val !== undefined && val !== null && val !== ""
                          );

                          return (
                            <li key={a.id} className="relative">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedActivityId((prev) =>
                                    prev === a.id ? null : a.id
                                  )
                                }
                                className="group flex w-full cursor-pointer items-center gap-4 rounded-2xl px-1 py-1.5 text-left transition-colors hover:bg-[#FAFBFD]"
                              >
                                {/* Left Timeline Node */}
                                <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center">
                                  {a.severity === "high" ? (
                                    <span
                                      aria-label="Severity tinggi"
                                      className="h-8 w-8 rounded-full border-[5px] border-[#F26419] bg-white shadow-[0_6px_14px_-4px_rgba(242,100,25,0.35)]"
                                    />
                                  ) : a.severity === "medium" ? (
                                    <span
                                      aria-label="Severity sedang"
                                      className="h-4 w-4 rounded-full bg-[#F26419] ring-4 ring-white shadow-[0_4px_10px_-2px_rgba(242,100,25,0.45)]"
                                    />
                                  ) : (
                                    <span
                                      aria-label="Severity rendah"
                                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[#BA00B5] text-white shadow-[0_6px_14px_-4px_rgba(186,0,181,0.45)]"
                                    >
                                      <Check className="h-4 w-4 stroke-[2.75]" />
                                    </span>
                                  )}
                                </div>

                                {/* Center Title & Date | Time */}
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[15px] font-bold leading-snug text-[#111827]">
                                    {activityLabels[a.activity_type] ??
                                      a.activity_type}
                                  </p>
                                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-medium text-[#8A94A6]">
                                    <span>{formatActivityDate(a.occurred_at)}</span>
                                    <span className="text-[#CBD5E1]">|</span>
                                    <span>{formatTimeID(a.occurred_at)} WIB</span>
                                  </p>
                                </div>

                                {/* Right Severity Pill & Chevron */}
                                <div className="flex shrink-0 items-center gap-2 pr-1">
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                      a.severity === "high"
                                        ? "bg-orange-50 text-[#D94E0F]"
                                        : a.severity === "medium"
                                          ? "bg-amber-50 text-amber-700"
                                          : "bg-fuchsia-50 text-[#9B0097]"
                                    }`}
                                  >
                                    {a.severity}
                                  </span>
                                  <ChevronRight
                                    className={`h-4 w-4 text-[#9CA3AF] transition-transform duration-200 group-hover:text-[#4B5563] ${
                                      isExpanded ? "rotate-90 text-[#111827]" : ""
                                    }`}
                                  />
                                </div>
                              </button>

                              {isExpanded && (
                                <div className="mt-1.5 ml-13 rounded-xl border border-slate-100 bg-[#F8FAFE] px-3.5 py-2.5 text-xs text-[#475569]">
                                  {detailEntries.length > 0 ? (
                                    <dl className="space-y-1">
                                      {detailEntries.map(([k, v]) => (
                                        <div
                                          key={k}
                                          className="flex flex-wrap items-baseline justify-between gap-2"
                                        >
                                          <dt className="font-semibold capitalize text-[#64748B]">
                                            {k.replace(/_/g, " ")}
                                          </dt>
                                          <dd className="font-medium text-[#1E293B]">
                                            {String(v)}
                                          </dd>
                                        </div>
                                      ))}
                                    </dl>
                                  ) : (
                                    <p>
                                      Tercatat otomatis oleh sistem pengawasan pada{" "}
                                      {formatActivityDate(a.occurred_at)} pukul{" "}
                                      {formatTimeID(a.occurred_at)} WIB.
                                    </p>
                                  )}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
