"use client";

import dynamic from "next/dynamic";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import type { EditorActivityType } from "@/components/exam/EssayEditor";
import { Modal } from "@/components/ui/Modal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDurationSeconds, formatTimeID, stripHtml } from "@/lib/utils";

const EssayEditor = dynamic(
  () => import("@/components/exam/EssayEditor").then((m) => m.EssayEditor),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[340px] rounded-2xl border border-slate-200 bg-white p-5 text-sm text-[#52607A]">
        Memuat editor jawaban...
      </div>
    ),
  }
);

type KeyboardLockNavigator = Navigator & {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>;
    unlock?: () => void;
  };
};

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

interface LocalDraftStore {
  answers: Record<string, string>;
  updatedAt: Record<string, number>;
}

const AUTOSAVE_DEBOUNCE_MS = 3500;
const LOCAL_DRAFT_DEBOUNCE_MS = 400;
const RETRY_BACKOFF_MS = [2000, 4000, 8000];

const ExamTimerBadge = memo(function ExamTimerBadge({
  initialSeconds,
  syncVersion,
  onExpire,
  secondsRef,
}: {
  initialSeconds: number;
  syncVersion: number;
  onExpire: () => void;
  secondsRef: React.MutableRefObject<number>;
}) {
  const [seconds, setSeconds] = useState(initialSeconds);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    setSeconds(initialSeconds);
    secondsRef.current = initialSeconds;
  }, [initialSeconds, syncVersion, secondsRef]);

  useEffect(() => {
    if (initialSeconds <= 0) return;
    const interval = window.setInterval(() => {
      setSeconds((prev) => {
        const next = Math.max(0, prev - 1);
        secondsRef.current = next;
        if (prev > 0 && next === 0) {
          window.clearInterval(interval);
          onExpireRef.current();
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [initialSeconds, syncVersion, secondsRef]);

  const isLowTime = seconds <= 300;

  return (
    <div
      className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-extrabold tabular-nums ${
        isLowTime
          ? "bg-rose-100 text-rose-700"
          : "bg-[#EEF0FF] text-[#4352D8]"
      }`}
      aria-live="polite"
    >
      <Clock className="h-4 w-4" />
      <span>{formatDurationSeconds(seconds)}</span>
    </div>
  );
});

const QuestionNavigator = memo(function QuestionNavigator({
  questions,
  answeredSet,
  answeredCount,
  activeIndex,
  onSelect,
}: {
  questions: WorkspacePayload["questions"];
  answeredSet: Set<string>;
  answeredCount: number;
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  return (
    <aside className="lg:col-span-3">
      <div className="rounded-2xl bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#1E293B]">Daftar Soal</h2>
          <StatusBadge tone="indigo">
            {answeredCount}/{questions.length} terisi
          </StatusBadge>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-3">
          {questions.map((q, idx) => {
            const filled = answeredSet.has(q.id);
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => onSelect(idx)}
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
  );
});

export default function ExamWorkspacePage() {
  const params = useParams<{ examId: string }>();
  const router = useRouter();

  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [answersMap, setAnswersMap] = useState<Record<string, string>>({});
  const [timerState, setTimerState] = useState({ seconds: 0, version: 0 });
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error" | "offline"
  >("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmIncompleteChecked, setConfirmIncompleteChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const dirtyRef = useRef<Set<string>>(new Set());
  const submittedRef = useRef(false);
  const hiddenAtRef = useRef<number | null>(null);
  const answersMapRef = useRef<Record<string, string>>({});
  answersMapRef.current = answersMap;
  const answerUpdatedAtRef = useRef<Record<string, number>>({});
  const activeIndexRef = useRef(0);
  activeIndexRef.current = activeIndex;
  const remainingSecondsRef = useRef(0);

  const savingRef = useRef(false);
  const pendingFlushRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const localDraftTimerRef = useRef<number | null>(null);
  const activityThrottleRef = useRef<Record<string, number>>({});

  const storageKey = `smart_exam_draft_${params.examId}`;

  const persistLocalDraft = useCallback(
    (nextMap: Record<string, string>, immediate = false) => {
      const write = () => {
        try {
          const payload: LocalDraftStore = {
            answers: nextMap,
            updatedAt: answerUpdatedAtRef.current,
          };
          localStorage.setItem(storageKey, JSON.stringify(payload));
        } catch {
          // Ignore storage quota errors
        }
      };

      if (localDraftTimerRef.current) {
        window.clearTimeout(localDraftTimerRef.current);
        localDraftTimerRef.current = null;
      }

      if (immediate) {
        write();
      } else {
        localDraftTimerRef.current = window.setTimeout(
          write,
          LOCAL_DRAFT_DEBOUNCE_MS
        );
      }
    },
    [storageKey]
  );

  const logActivity = useCallback(
    async (
      sessionId: string,
      activity_type:
        | EditorActivityType
        | "tab_switched"
        | "window_blur"
        | "fullscreen_exited"
        | "tab_returned"
        | "heartbeat",
      activity_details: Record<string, unknown> = {}
    ) => {
      if (submittedRef.current) return;
      const now = Date.now();
      const last = activityThrottleRef.current[activity_type] ?? 0;
      const throttleMs =
        activity_type === "tab_returned"
          ? 0
          : activity_type === "heartbeat"
            ? 5000
            : 1500;
      if (throttleMs > 0 && now - last < throttleMs) {
        return;
      }
      activityThrottleRef.current[activity_type] = now;

      try {
        await fetch(`/api/sessions/${sessionId}/activity`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ activity_type, activity_details }),
          keepalive: true,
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
          cache: "no-store",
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

        // Merge server answers with any newer local offline recovery draft
        const map: Record<string, string> = {};
        const serverSavedMs: Record<string, number> = {};
        for (const ans of data.answers) {
          map[ans.question_id] = ans.answer_text;
          const ms = new Date(ans.last_saved_at).getTime();
          if (Number.isFinite(ms)) {
            serverSavedMs[ans.question_id] = ms;
            answerUpdatedAtRef.current[ans.question_id] = ms;
          }
        }

        try {
          const localRaw = localStorage.getItem(storageKey);
          if (localRaw) {
            const parsed = JSON.parse(localRaw) as
              | LocalDraftStore
              | Record<string, string>;
            const localAnswers =
              "answers" in parsed && parsed.answers && typeof parsed.answers === "object"
                ? (parsed as LocalDraftStore).answers
                : (parsed as Record<string, string>);
            const localTimestamps =
              "updatedAt" in parsed && parsed.updatedAt && typeof parsed.updatedAt === "object"
                ? (parsed as LocalDraftStore).updatedAt
                : {};

            for (const [qId, html] of Object.entries(localAnswers)) {
              if (typeof html !== "string") continue;
              const localMs = Number(localTimestamps[qId] ?? 0);
              const srvMs = serverSavedMs[qId] ?? 0;
              if ((!map[qId] && html) || (localMs > srvMs && html !== map[qId])) {
                map[qId] = html;
                answerUpdatedAtRef.current[qId] = localMs || Date.now();
                dirtyRef.current.add(qId);
              }
            }
          }
        } catch {
          // Ignore storage errors
        }

        setWorkspace(data);
        setAnswersMap(map);
        setTimerState({ seconds: data.remaining_seconds, version: 1 });
        remainingSecondsRef.current = data.remaining_seconds;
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

  const handleOpenConfirmModal = useCallback(() => {
    setConfirmIncompleteChecked(false);
    setConfirmOpen(true);
  }, []);

  const handleCloseConfirmModal = useCallback(() => {
    if (submitting) return;
    setConfirmOpen(false);
    setConfirmIncompleteChecked(false);
  }, [submitting]);

  const handleSubmitExam = useCallback(
    async (reason: "manual" | "time_expired" = "manual") => {
      if (!workspace || submittedRef.current) return;

      if (reason === "manual" && workspace.questions.length > 0) {
        const hasAnyAnswer = workspace.questions.some(
          (q) => stripHtml(answersMapRef.current[q.id] ?? "").length > 0
        );
        if (!hasAnyAnswer) {
          setNotice(
            "Minimal 1 soal harus diisi sebelum mengumpulkan ujian."
          );
          return;
        }
      }

      submittedRef.current = true;
      setSubmitting(true);

      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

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
          dirtyRef.current.clear();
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
        const errJson = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        submittedRef.current = false;
        setNotice(
          errJson?.error ??
            "Gagal mengumpulkan ujian. Silakan coba tekan Kumpulkan lagi."
        );
      } catch {
        submittedRef.current = false;
        setNotice(
          "Koneksi internet terputus saat mengumpulkan. Jawaban tetap tersimpan lokal, coba lagi saat online."
        );
      } finally {
        setSubmitting(false);
        setConfirmOpen(false);
        setConfirmIncompleteChecked(false);
      }
    },
    [params.examId, router, storageKey, unlockKeyboard, workspace]
  );

  // Batch autosave with in-flight mutex, retry backoff, and keepalive support
  const flushSave = useCallback(
    async (options?: { keepalive?: boolean }) => {
      if (!workspace || submittedRef.current) return;
      const dirtyIds = Array.from(dirtyRef.current);
      if (dirtyIds.length === 0) return;

      if (savingRef.current) {
        pendingFlushRef.current = true;
        return;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSaveState("offline");
        return;
      }

      savingRef.current = true;
      setSaveState("saving");

      const batchPayload = dirtyIds.map((qId) => ({
        question_id: qId,
        answer_text: answersMapRef.current[qId] ?? "",
        client_updated_at: new Date(
          answerUpdatedAtRef.current[qId] ?? Date.now()
        ).toISOString(),
      }));

      const snapshotById = new Map(
        batchPayload.map((item) => [item.question_id, item.answer_text])
      );

      try {
        const res = await fetch(`/api/sessions/${workspace.session.id}/autosave`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            answers: batchPayload,
            current_question_order: activeIndexRef.current + 1,
          }),
          keepalive: Boolean(options?.keepalive),
        });

        if (!res.ok) {
          throw new Error(`Autosave HTTP ${res.status}`);
        }

        const data = await res.json();
        if (data.expired) {
          savingRef.current = false;
          void handleSubmitExam("time_expired");
          return;
        }

        if (typeof data.remaining_seconds === "number") {
          setTimerState((prev) => ({
            seconds: data.remaining_seconds,
            version: prev.version + 1,
          }));
          remainingSecondsRef.current = data.remaining_seconds;
        }

        // Only clear dirty flag if student hasn't edited further while request was in flight
        for (const [qId, sentText] of snapshotById.entries()) {
          if ((answersMapRef.current[qId] ?? "") === sentText) {
            dirtyRef.current.delete(qId);
          }
        }

        retryAttemptRef.current = 0;
        if (retryTimerRef.current) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }

        setLastSavedAt(data.saved_at);
        setSaveState("saved");
      } catch {
        const offline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        setSaveState(offline ? "offline" : "error");

        if (!options?.keepalive && !retryTimerRef.current && !submittedRef.current) {
          const delay =
            RETRY_BACKOFF_MS[
              Math.min(retryAttemptRef.current, RETRY_BACKOFF_MS.length - 1)
            ];
          retryAttemptRef.current += 1;
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            void flushSave();
          }, delay);
        }
      } finally {
        savingRef.current = false;
        if (pendingFlushRef.current && !submittedRef.current) {
          pendingFlushRef.current = false;
          void flushSave();
        }
      }
    },
    [workspace, handleSubmitExam]
  );

  // Save on reconnect, pagehide, beforeunload, and initial dirty draft recovery
  useEffect(() => {
    if (!workspace) return;

    if (dirtyRef.current.size > 0) {
      void flushSave();
    }

    const onOnline = () => {
      retryAttemptRef.current = 0;
      if (dirtyRef.current.size > 0) {
        void flushSave();
      }
    };

    const onPageHide = () => {
      persistLocalDraft(answersMapRef.current, true);
      if (dirtyRef.current.size > 0) {
        void flushSave({ keepalive: true });
      }
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      if (localDraftTimerRef.current) window.clearTimeout(localDraftTimerRef.current);
    };
  }, [workspace, flushSave, persistLocalDraft]);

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
      if (document.hidden && dirtyRef.current.size > 0) {
        persistLocalDraft(answersMapRef.current, true);
        void flushSave({ keepalive: true });
      }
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

    const onFocus = () => {
      if (document.hidden || submittedRef.current) return;
      void logActivity(sessionId, "tab_returned", { reason: "window_focused" });
    };

    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) {
        lockEscapeKey();
        if (!submittedRef.current) {
          void logActivity(sessionId, "heartbeat", {
            reason: "fullscreen_restored",
          });
        }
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
    window.addEventListener("focus", onFocus);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    window.addEventListener("keydown", blockEscapeAndF11, true);
    window.addEventListener("keyup", blockEscapeAndF11, true);

    const heartbeatInterval = window.setInterval(() => {
      if (
        document.hidden ||
        submittedRef.current ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      ) {
        return;
      }
      void logActivity(sessionId, "heartbeat", { reason: "periodic_heartbeat" });
    }, 25_000);

    return () => {
      window.clearInterval(heartbeatInterval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      window.removeEventListener("keydown", blockEscapeAndF11, true);
      window.removeEventListener("keyup", blockEscapeAndF11, true);
      unlockKeyboard();
    };
  }, [
    workspace,
    logActivity,
    lockEscapeKey,
    unlockKeyboard,
    requestFullscreen,
    flushSave,
    persistLocalDraft,
  ]);

  const handleAnswerChange = useCallback(
    (questionId: string, html: string) => {
      answerUpdatedAtRef.current[questionId] = Date.now();
      dirtyRef.current.add(questionId);

      setAnswersMap((prev) => {
        if (prev[questionId] === html) return prev;
        const next = { ...prev, [questionId]: html };
        persistLocalDraft(next);
        return next;
      });

      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void flushSave();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [flushSave, persistLocalDraft]
  );

  const handleSelectQuestion = useCallback(
    (nextIndex: number) => {
      if (nextIndex === activeIndexRef.current) return;
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      setActiveIndex(nextIndex);
      if (dirtyRef.current.size > 0) {
        void flushSave();
      }
    },
    [flushSave]
  );

  const handleEditorActivity = useCallback(
    (type: EditorActivityType, details?: Record<string, unknown>) => {
      if (!workspace?.exam.monitoring_config.detectCopyPaste) return;
      void logActivity(workspace.session.id, type, details);
      if (type !== "context_menu") {
        setNotice(
          `Aktivitas ${type.replace("_", " ")} terdeteksi dan dicatat pada log ujian.`
        );
      }
    },
    [workspace, logActivity]
  );

  const handleTimerExpire = useCallback(() => {
    void handleSubmitExam("time_expired");
  }, [handleSubmitExam]);

  const { answeredSet, answeredCount, unansweredQuestions } = useMemo(() => {
    const set = new Set<string>();
    const unanswered: WorkspacePayload["questions"] = [];
    if (workspace) {
      for (const q of workspace.questions) {
        if (stripHtml(answersMap[q.id] ?? "").length > 0) {
          set.add(q.id);
        } else {
          unanswered.push(q);
        }
      }
    }
    return {
      answeredSet: set,
      answeredCount: set.size,
      unansweredQuestions: unanswered,
    };
  }, [workspace, answersMap]);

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
            <div
              className="flex items-center gap-1.5 rounded-full bg-[#F4F6FC] px-3 py-1.5 text-xs font-semibold text-[#52607A]"
              aria-live="polite"
            >
              {saveState === "offline" ? (
                <>
                  <CloudOff className="h-3.5 w-3.5 text-amber-600" />
                  <span>Offline (tersimpan lokal)</span>
                </>
              ) : saveState === "error" ? (
                <>
                  <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                  <span>Gagal menyimpan (tersimpan lokal)</span>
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

            {/* Isolated Server-Validated Countdown Timer */}
            <ExamTimerBadge
              initialSeconds={timerState.seconds}
              syncVersion={timerState.version}
              onExpire={handleTimerExpire}
              secondsRef={remainingSecondsRef}
            />

            <button
              type="button"
              onClick={handleOpenConfirmModal}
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
        <QuestionNavigator
          questions={workspace.questions}
          answeredSet={answeredSet}
          answeredCount={answeredCount}
          activeIndex={activeIndex}
          onSelect={handleSelectQuestion}
        />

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
                onActivity={handleEditorActivity}
              />

              {/* Question Navigation Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() =>
                    handleSelectQuestion(Math.max(0, activeIndex - 1))
                  }
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-5 text-sm font-semibold text-[#1E293B] hover:bg-[#F3F5FD] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Soal Sebelumnya</span>
                </button>

                {activeIndex < workspace.questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleSelectQuestion(
                        Math.min(workspace.questions.length - 1, activeIndex + 1)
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
                    onClick={handleOpenConfirmModal}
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
      {(() => {
        const hasQuestions = workspace.questions.length > 0;
        const hasNoAnswers = hasQuestions && answeredCount === 0;
        const hasPartialUnanswered =
          hasQuestions && answeredCount > 0 && unansweredQuestions.length > 0;
        const isManualSubmitDisabled =
          submitting ||
          hasNoAnswers ||
          (hasPartialUnanswered && !confirmIncompleteChecked);
        const unansweredNumbers = unansweredQuestions
          .map((q) => q.question_order)
          .join(", ");

        return (
          <Modal
            open={confirmOpen}
            onClose={handleCloseConfirmModal}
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
                    {formatDurationSeconds(remainingSecondsRef.current)}
                  </strong>
                </p>
              </div>

              {hasNoAnswers ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
                  <p className="font-bold">Belum ada soal yang diisi</p>
                  <p className="mt-1 text-xs leading-relaxed text-rose-800">
                    Anda belum mengisi satu pun jawaban. Pengumpulan manual
                    dinonaktifkan sampai minimal 1 soal terjawab agar tidak
                    terkumpul secara tidak sengaja.
                  </p>
                </div>
              ) : hasPartialUnanswered ? (
                <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <div>
                    <p className="font-bold">
                      Masih ada {unansweredQuestions.length} soal yang belum diisi
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-amber-800">
                      Soal nomor {unansweredNumbers} belum memiliki jawaban.
                      Pastikan Anda sudah memeriksa semua soal sebelum
                      mengumpulkan.
                    </p>
                  </div>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-200 bg-white/80 p-3 text-xs font-semibold text-[#1E293B]">
                    <input
                      type="checkbox"
                      checked={confirmIncompleteChecked}
                      onChange={(e) =>
                        setConfirmIncompleteChecked(e.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 accent-[#6675F7]"
                    />
                    <span>
                      Saya menyadari masih ada {unansweredQuestions.length} soal
                      yang belum diisi dan tetap ingin mengumpulkan ujian.
                    </span>
                  </label>
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800">
                  Semua {workspace.questions.length} soal telah terjawab dan siap
                  dikumpulkan.
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCloseConfirmModal}
                  className="min-h-11 cursor-pointer rounded-full border border-slate-200 px-5 text-sm font-semibold text-[#52607A] hover:bg-slate-50"
                >
                  Periksa Kembali
                </button>
                <button
                  type="button"
                  disabled={isManualSubmitDisabled}
                  onClick={() => handleSubmitExam("manual")}
                  className="min-h-11 cursor-pointer rounded-full bg-[#6675F7] px-6 text-sm font-bold text-white hover:bg-[#5363EA] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {submitting ? "Mengumpulkan..." : "Ya, Kumpulkan Sekarang"}
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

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
