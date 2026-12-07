"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Maximize2,
  Send,
  ShieldAlert,
} from "lucide-react";

type KeyboardLockNavigator = Navigator & {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>;
    unlock?: () => void;
  };
};
import { EssayEditor } from "@/components/exam/EssayEditor";
import { Modal } from "@/components/ui/Modal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDurationSeconds, formatTimeID, stripHtml } from "@/lib/utils";

interface WorkspacePayload {
  server_now: string;
  remaining_seconds: number;
  course: { id: string; course_name: string; course_code: string };
  exam: {
    id: string;
    title: string;
    duration_minutes: number;
    monitoring_config: {
      detectCopyPaste: boolean;
      detectTabSwitch: boolean;
      requireFullscreen: boolean;
    };
  };
  session: {
    id: string;
    status: string;
    expires_at: string;
    submitted_at: string | null;
    current_question_order: number;
  };
  questions: Array<{
    id: string;
    question_text: string;
    question_order: number;
    weight: number;
  }>;
  answers: Array<{
    question_id: string;
    answer_text: string;
    last_saved_at: string;
  }>;
}

export default function ExamWorkspacePage() {
  const params = useParams<{ examId: string }>();
  const router = useRouter();

  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [answersMap, setAnswersMap] = useState<Record<string, string>>({});
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "offline"
  >("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const dirtyRef = useRef<Set<string>>(new Set());
  const submittedRef = useRef(false);
  const hiddenAtRef = useRef<number | null>(null);
  const answersMapRef = useRef<Record<string, string>>({});
  answersMapRef.current = answersMap;

  const storageKey = `smart_exam_draft_${params.examId}`;

  const logActivity = useCallback(
    async (
      sessionId: string,
      activity_type:
        | "copy_detected"
        | "paste_detected"
        | "cut_detected"
        | "context_menu"
        | "drag_drop"
        | "tab_switched"
        | "window_blur"
        | "fullscreen_exited"
        | "tab_returned",
      activity_details: Record<string, unknown> = {}
    ) => {
      if (submittedRef.current) return;
      try {
        await fetch(`/api/sessions/${sessionId}/activity`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ activity_type, activity_details }),
        });
      } catch {
        // Offline safe
      }
    },
    []
  );

  // Start or resume server-validated exam session
  useEffect(() => {
    const startSession = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/student/exams/${params.examId}/start`, {
          method: "POST",
        });
        const json = await res.json();
        if (!res.ok) {
          setError(json.error ?? "Tidak dapat memulai sesi ujian.");
          return;
        }
        const data = json as WorkspacePayload;
        if (
          data.session.status === "submitted" ||
          data.session.status === "time_expired"
        ) {
          router.replace(`/student/exams/${params.examId}/submitted`);
          return;
        }

        // Merge server answers with any local offline recovery draft
        const map: Record<string, string> = {};
        for (const ans of data.answers) {
          map[ans.question_id] = ans.answer_text;
        }
        try {
          const localRaw = localStorage.getItem(storageKey);
          if (localRaw) {
            const localDraft = JSON.parse(localRaw) as Record<string, string>;
            for (const [qId, html] of Object.entries(localDraft)) {
              if (!map[qId] && html) {
                map[qId] = html;
                dirtyRef.current.add(qId);
              }
            }
          }
        } catch {
          // Ignore storage errors
        }

        setWorkspace(data);
        setAnswersMap(map);
        setRemainingSeconds(data.remaining_seconds);
        const startIdx = Math.max(
          0,
          Math.min(
            data.questions.length - 1,
            (data.session.current_question_order || 1) - 1
          )
        );
        setActiveIndex(startIdx);
      } catch {
        setError("Gagal terhubung ke server ujian. Periksa koneksi internet Anda.");
      } finally {
        setLoading(false);
      }
    };
    startSession();
  }, [params.examId, router, storageKey]);

  const lockEscapeKey = useCallback(async () => {
    const nav = navigator as KeyboardLockNavigator;
    if (nav.keyboard?.lock) {
      try {
        await nav.keyboard.lock(["Escape"]);
      } catch {
        // Not supported or requires fullscreen/top-level context
      }
    }
  }, []);

  const unlockKeyboard = useCallback(() => {
    const nav = navigator as KeyboardLockNavigator;
    try {
      nav.keyboard?.unlock?.();
    } catch {
      // ignore
    }
  }, []);

  const requestFullscreen = useCallback(async () => {
    if (document.documentElement.requestFullscreen) {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        }
        await lockEscapeKey();
      } catch {
        // Browser may require a direct user gesture
      }
    }
  }, [lockEscapeKey]);

  const handleSubmitExam = useCallback(
    async (reason: "manual" | "time_expired" = "manual") => {
      if (!workspace || submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);

      const allAnswers = workspace.questions.map((q) => ({
        question_id: q.id,
        answer_text: answersMapRef.current[q.id] ?? "",
      }));

      try {
        const res = await fetch(`/api/sessions/${workspace.session.id}/submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason, answers: allAnswers }),
        });
        if (res.ok) {
          try {
            localStorage.removeItem(storageKey);
          } catch {
            // ignore
          }
          unlockKeyboard();
          if (document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
          }
          router.replace(`/student/exams/${params.examId}/submitted`);
          return;
        }
        submittedRef.current = false;
        setNotice("Gagal mengumpulkan ujian. Silakan coba tekan Kumpulkan lagi.");
      } catch {
        submittedRef.current = false;
        setNotice(
          "Koneksi internet terputus saat mengumpulkan. Jawaban tetap tersimpan lokal, coba lagi saat online."
        );
      } finally {
        setSubmitting(false);
        setConfirmOpen(false);
      }
    },
    [params.examId, router, storageKey, unlockKeyboard, workspace]
  );

  // Server-synced countdown timer
  useEffect(() => {
    if (!workspace) return;
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          handleSubmitExam("time_expired");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [workspace, handleSubmitExam]);

  // Periodic autosave every 3 seconds (PRD §2.1: 2-5 seconds)
  useEffect(() => {
    if (!workspace) return;
    const sessionId = workspace.session.id;

    const flushSave = async () => {
      if (submittedRef.current) return;
      const currentQ = workspace.questions[activeIndex];
      if (!currentQ) return;

      const dirtyIds = Array.from(dirtyRef.current);
      if (dirtyIds.length === 0) return;

      setSaveState("saving");
      try {
        for (const qId of dirtyIds) {
          const res = await fetch(`/api/sessions/${sessionId}/autosave`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              question_id: qId,
              answer_text: answersMapRef.current[qId] ?? "",
              current_question_order: activeIndex + 1,
            }),
          });
          if (!res.ok) throw new Error("Autosave gagal");
          const data = await res.json();
          if (data.expired) {
            handleSubmitExam("time_expired");
            return;
          }
          if (typeof data.remaining_seconds === "number") {
            setRemainingSeconds(data.remaining_seconds);
          }
          dirtyRef.current.delete(qId);
          setLastSavedAt(data.saved_at);
        }
        setSaveState("saved");
      } catch {
        setSaveState("offline");
      }
    };

    const timer = window.setInterval(flushSave, 3000);
    return () => window.clearInterval(timer);
  }, [workspace, activeIndex, handleSubmitExam]);

  // Anti-cheating monitoring: Tab Switch (Visibility API), Window Blur, Fullscreen, Global Copy/Paste
  useEffect(() => {
    if (!workspace) return;
    const sessionId = workspace.session.id;
    const cfg = workspace.exam.monitoring_config;

    const showNotice = (msg: string) => {
      setNotice(msg);
      window.setTimeout(() => {
        setNotice((cur) => (cur === msg ? null : cur));
      }, 6000);
    };

    const onVisibilityChange = () => {
      if (!cfg.detectTabSwitch) return;
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        logActivity(sessionId, "tab_switched", {
          reason: "visibility_hidden",
        });
      } else if (hiddenAtRef.current) {
        const inactiveSeconds = Math.max(
          1,
          Math.round((Date.now() - hiddenAtRef.current) / 1000)
        );
        hiddenAtRef.current = null;
        logActivity(sessionId, "tab_switched", {
          inactive_seconds: inactiveSeconds,
          reason: "returned_after_tab_switch",
        });
        logActivity(sessionId, "tab_returned", { inactive_seconds: inactiveSeconds });
        showNotice(
          `Perpindahan tab selama ${inactiveSeconds} detik telah dicatat pada riwayat aktivitas ujian.`
        );
      }
    };

    const onBlur = () => {
      if (!cfg.detectTabSwitch || document.hidden) return;
      logActivity(sessionId, "window_blur", { reason: "window_lost_focus" });
    };

    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) {
        lockEscapeKey();
      } else if (!submittedRef.current) {
        logActivity(sessionId, "fullscreen_exited", {
          reason: "exited_fullscreen_mode",
        });
        showNotice(
          "Mode layar penuh wajib tetap aktif selama ujian. Aktivitas ini dicatat pada log pengawasan."
        );
        requestFullscreen();
      }
    };

    const blockEscapeAndF11 = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" ||
        e.code === "Escape" ||
        e.key === "F11" ||
        e.code === "F11"
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };

    const initialFullscreen = Boolean(document.fullscreenElement);
    setIsFullscreen(initialFullscreen);
    if (initialFullscreen) {
      lockEscapeKey();
    } else {
      requestFullscreen();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onBlur);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    window.addEventListener("keydown", blockEscapeAndF11, true);
    window.addEventListener("keyup", blockEscapeAndF11, true);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      window.removeEventListener("keydown", blockEscapeAndF11, true);
      window.removeEventListener("keyup", blockEscapeAndF11, true);
      unlockKeyboard();
    };
  }, [workspace, logActivity, lockEscapeKey, unlockKeyboard, requestFullscreen]);

  const handleAnswerChange = (questionId: string, html: string) => {
    setAnswersMap((prev) => {
      const next = { ...prev, [questionId]: html };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    dirtyRef.current.add(questionId);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FC] p-6">
        <div className="rounded-2xl bg-white px-8 py-6 text-sm font-semibold text-[#52607A] shadow-sm">
          Menyiapkan ruang ujian dan menyinkronkan timer server...
        </div>
      </div>
    );
  }

  if (error || !workspace) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FC] p-6">
        <div className="max-w-md rounded-3xl bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-10 w-10 text-rose-600" />
          <h1 className="mt-3 text-lg font-bold text-[#1E293B]">
            Sesi Ujian Tidak Dapat Dimuat
          </h1>
          <p className="mt-2 text-sm text-[#52607A]">
            {error ?? "Terjadi kesalahan saat membuka ruang ujian."}
          </p>
          <button
            type="button"
            onClick={() => router.push("/student")}
            className="mt-5 inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#6675F7] px-6 text-sm font-semibold text-white"
          >
            Kembali ke Dashboard
          </button>
        </div>
      </div>
    );
  }

  const currentQuestion = workspace.questions[activeIndex];
  const answeredCount = workspace.questions.filter(
    (q) => stripHtml(answersMap[q.id] ?? "").length > 0
  ).length;
  const isLowTime = remainingSeconds <= 300;

  return (
    <div className="min-h-screen bg-[#F5F7FC]">
      {/* Clean Distraction-Free Sticky Exam Header (No Three.js) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-xs sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-[#5363EA]">
              {workspace.course.course_code} · {workspace.course.course_name}
            </p>
            <h1 className="text-base font-extrabold text-[#1E293B] sm:text-lg">
              {workspace.exam.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Autosave Status */}
            <div className="flex items-center gap-1.5 rounded-full bg-[#F4F6FC] px-3 py-1.5 text-xs font-semibold text-[#52607A]">
              {saveState === "offline" ? (
                <>
                  <CloudOff className="h-3.5 w-3.5 text-amber-600" />
                  <span>Offline (tersimpan lokal)</span>
                </>
              ) : saveState === "saving" ? (
                <>
                  <Cloud className="h-3.5 w-3.5 text-[#6675F7]" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {lastSavedAt
                      ? `Tersimpan ${formatTimeID(lastSavedAt)}`
                      : "Autosave aktif"}
                  </span>
                </>
              )}
            </div>

            {/* Fullscreen Button */}
            {!isFullscreen && (
              <button
                type="button"
                onClick={requestFullscreen}
                className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-[#1E293B] hover:bg-[#F3F5FD]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Layar Penuh</span>
              </button>
            )}

            {/* Server-Validated Countdown Timer */}
            <div
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-extrabold tabular-nums ${
                isLowTime
                  ? "bg-rose-100 text-rose-700"
                  : "bg-[#EEF0FF] text-[#4352D8]"
              }`}
              aria-live="polite"
            >
              <Clock className="h-4 w-4" />
              <span>{formatDurationSeconds(remainingSeconds)}</span>
            </div>

            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#6675F7] px-4 text-xs font-bold text-white hover:bg-[#5363EA] sm:text-sm"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Kumpulkan</span>
            </button>
          </div>
        </div>
      </header>

      {/* Activity Notice Banner */}
      {notice && (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6">
          <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900 sm:text-sm">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
            <span>{notice}</span>
          </div>
        </div>
      )}

      {/* Main Workspace Grid */}
      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Question Navigator Sidebar */}
        <aside className="lg:col-span-3">
          <div className="rounded-2xl bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#1E293B]">Daftar Soal</h2>
              <StatusBadge tone="indigo">
                {answeredCount}/{workspace.questions.length} terisi
              </StatusBadge>
            </div>

            <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-3">
              {workspace.questions.map((q, idx) => {
                const filled = stripHtml(answersMap[q.id] ?? "").length > 0;
                const isCurrent = idx === activeIndex;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`flex h-11 cursor-pointer items-center justify-center rounded-xl text-sm font-bold transition-colors ${
                      isCurrent
                        ? "bg-[#6675F7] text-white shadow-sm"
                        : filled
                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                          : "bg-[#F4F6FC] text-[#52607A] hover:bg-[#EEF0FF]"
                    }`}
                  >
                    {q.question_order}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 border-t border-slate-100 pt-4 text-xs text-[#52607A]">
              <p className="font-semibold text-[#1E293B]">Pengawasan Aktif</p>
              <p className="mt-1 leading-relaxed">
                Copy-paste, perpindahan tab, dan status layar penuh dicatat
                otomatis selama sesi berlangsung.
              </p>
            </div>
          </div>
        </aside>

        {/* Active Question & Essay Editor */}
        <section className="space-y-5 lg:col-span-9">
          {currentQuestion && (
            <>
              <div className="rounded-2xl bg-white p-6 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#5363EA]">
                    Soal Nomor {currentQuestion.question_order} dari{" "}
                    {workspace.questions.length}
                  </span>
                  <span className="text-xs font-semibold text-[#52607A]">
                    Bobot {currentQuestion.weight}%
                  </span>
                </div>
                <p className="mt-3 text-base font-semibold leading-relaxed text-[#1E293B] sm:text-lg">
                  {currentQuestion.question_text}
                </p>
              </div>

              <EssayEditor
                value={answersMap[currentQuestion.id] ?? ""}
                onChange={(html) => handleAnswerChange(currentQuestion.id, html)}
                disabled={submitting}
                onActivity={(type, details) => {
                  if (workspace.exam.monitoring_config.detectCopyPaste) {
                    logActivity(workspace.session.id, type, details);
                    if (type !== "context_menu") {
                      setNotice(
                        `Aktivitas ${type.replace("_", " ")} terdeteksi dan dicatat pada log ujian.`
                      );
                    }
                  }
                }}
              />

              {/* Question Navigation Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-5 text-sm font-semibold text-[#1E293B] hover:bg-[#F3F5FD] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Soal Sebelumnya</span>
                </button>

                {activeIndex < workspace.questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveIndex((i) =>
                        Math.min(workspace.questions.length - 1, i + 1)
                      )
                    }
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white hover:bg-[#5363EA]"
                  >
                    <span>Soal Berikutnya</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmOpen(true)}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-emerald-600 px-6 text-sm font-bold text-white hover:bg-emerald-700"
                  >
                    <Send className="h-4 w-4" />
                    <span>Selesai & Kumpulkan Ujian</span>
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      </main>

      {/* Confirm Submit Modal */}
      <Modal
        open={confirmOpen}
        onClose={() => !submitting && setConfirmOpen(false)}
        title="Konfirmasi Pengumpulan Ujian"
        subtitle="Setelah dikumpulkan, jawaban akan dikunci dan tidak dapat diubah kembali."
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#F4F6FC] p-4 text-sm text-[#334155]">
            <p>
              Soal terjawab:{" "}
              <strong className="text-[#1E293B]">
                {answeredCount} dari {workspace.questions.length} soal
              </strong>
            </p>
            <p className="mt-1">
              Sisa waktu:{" "}
              <strong className="text-[#1E293B]">
                {formatDurationSeconds(remainingSeconds)}
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
              className="min-h-11 cursor-pointer rounded-full border border-slate-200 px-5 text-sm font-semibold text-[#52607A] hover:bg-slate-50"
            >
              Periksa Kembali
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmitExam("manual")}
              className="min-h-11 cursor-pointer rounded-full bg-[#6675F7] px-6 text-sm font-bold text-white hover:bg-[#5363EA] disabled:opacity-50"
            >
              {submitting ? "Mengumpulkan..." : "Ya, Kumpulkan Sekarang"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Mandatory Fullscreen Lock Overlay */}
      {!isFullscreen && !submitting && !submittedRef.current && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#0F172A]/85 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fullscreen-lock-title"
        >
          <div className="w-full max-w-md rounded-3xl border border-white/15 bg-white p-7 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EEF0FF] text-[#4352D8]">
              <Maximize2 className="h-7 w-7" />
            </div>
            <h2
              id="fullscreen-lock-title"
              className="mt-4 text-xl font-extrabold text-[#1E293B]"
            >
              Mode Layar Penuh Wajib Aktif
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#52607A]">
              Halaman pengerjaan soal dikunci dalam mode layar penuh dan tombol{" "}
              <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-[#1E293B]">
                Esc
              </kbd>{" "}
              dinonaktifkan selama ujian berlangsung. Aktifkan layar penuh untuk
              melanjutkan mengerjakan soal.
            </p>
            <button
              type="button"
              onClick={requestFullscreen}
              className="mt-6 inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#6675F7] px-6 text-sm font-bold text-white shadow-[0_12px_24px_-10px_rgba(102,117,247,0.85)] transition-colors hover:bg-[#5363EA]"
            >
              <Maximize2 className="h-4 w-4" />
              <span>Aktifkan Layar Penuh & Lanjutkan</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
