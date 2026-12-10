"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Clock, Loader2, RotateCcw, ShieldCheck, Volume2 } from "lucide-react";
import { formatTimeID } from "@/lib/utils";
import { buildProctorSpeechText } from "@/lib/notification-speech";
import {
  clearCachedProctorAudio,
  initAudioUnlock,
  playProctorVoice,
  stopProctorVoice,
  type ProctorAudioProvider,
  type ProctorAudioState,
} from "@/lib/proctor-audio";

interface IncomingNotification {
  id: string;
  exam_id: string;
  exam_title?: string;
  student_id: string;
  sender_id: string;
  sender_name: string;
  message: string;
  created_at: string;
  read_at: string | null;
}

function RedPushpin() {
  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
      className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 drop-shadow-[0_6px_8px_rgba(127,29,29,0.3)]"
    >
      <defs>
        <radialGradient
          id="red-pushpin-top"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(19 10) rotate(55) scale(16 14)"
        >
          <stop offset="0%" stopColor="#FCA5A5" />
          <stop offset="42%" stopColor="#EF4444" />
          <stop offset="100%" stopColor="#B91C1C" />
        </radialGradient>
        <linearGradient
          id="red-pushpin-stem"
          x1="16"
          y1="16"
          x2="28"
          y2="28"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#DC2626" />
          <stop offset="50%" stopColor="#F87171" />
          <stop offset="100%" stopColor="#991B1B" />
        </linearGradient>
        <radialGradient
          id="red-pushpin-base"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(20 25) rotate(35) scale(15 9)"
        >
          <stop offset="0%" stopColor="#F87171" />
          <stop offset="55%" stopColor="#DC2626" />
          <stop offset="100%" stopColor="#7F1D1D" />
        </radialGradient>
      </defs>

      {/* Soft cast shadow on card */}
      <ellipse cx="24" cy="33" rx="11.5" ry="4.5" fill="#1E293B" fillOpacity="0.18" />

      {/* Needle anchor point */}
      <path d="M22 30L20.8 34.5L23.2 30Z" fill="#64748B" />

      {/* Bottom collar disc */}
      <ellipse cx="22" cy="27.5" rx="11" ry="5.5" fill="url(#red-pushpin-base)" />
      <ellipse
        cx="22"
        cy="26.5"
        rx="10.2"
        ry="4.8"
        fill="#DC2626"
        stroke="#FCA5A5"
        strokeOpacity="0.45"
        strokeWidth="0.7"
      />

      {/* Tapered neck */}
      <path
        d="M16.5 14.5C16.5 14.5 17.6 22 16.2 26.2C18.2 28.1 25.8 28.1 27.8 26.2C26.4 22 27.5 14.5 27.5 14.5H16.5Z"
        fill="url(#red-pushpin-stem)"
      />

      {/* Top glossy head */}
      <ellipse cx="22" cy="13.5" rx="11" ry="6" fill="#991B1B" />
      <ellipse cx="22" cy="12" rx="11" ry="5.8" fill="url(#red-pushpin-top)" />
      <ellipse cx="18.8" cy="10.2" rx="4.4" ry="1.8" fill="#FFFFFF" fillOpacity="0.48" />
    </svg>
  );
}

function WarningTriangleIcon() {
  return (
    <svg
      viewBox="0 0 36 34"
      fill="none"
      aria-hidden="true"
      className="h-9 w-9 shrink-0"
    >
      <path
        d="M15.4 3.4C16.55 1.4 19.45 1.4 20.6 3.4L33.8 26.3C34.95 28.3 33.51 30.8 31.2 30.8H4.8C2.49 30.8 1.05 28.3 2.2 26.3L15.4 3.4Z"
        fill="#DC141D"
      />
      <rect x="16.4" y="10.8" width="3.2" height="10.5" rx="1.6" fill="#FFFFFF" />
      <circle cx="18" cy="25.2" r="1.9" fill="#FFFFFF" />
    </svg>
  );
}

function WarningCircleIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="mt-0.5 h-6 w-6 shrink-0"
    >
      <circle cx="12" cy="12" r="11" fill="#DC141D" />
      <rect x="10.8" y="6.3" width="2.4" height="7.4" rx="1.2" fill="#FFFFFF" />
      <circle cx="12" cy="16.5" r="1.4" fill="#FFFFFF" />
    </svg>
  );
}

export function StudentNotificationPopup() {
  const [queue, setQueue] = useState<IncomingNotification[]>([]);
  const [acknowledging, setAcknowledging] = useState(false);
  const [studentName, setStudentName] = useState("");
  const [audioState, setAudioState] = useState<ProctorAudioState | "idle">("idle");
  const [audioProvider, setAudioProvider] = useState<ProctorAudioProvider>(null);
  const dismissedIdsRef = useRef<Set<string>>(new Set());
  const sequenceMapRef = useRef<Map<string, number>>(new Map());
  const nextSeqRef = useRef(1);
  const ackButtonRef = useRef<HTMLButtonElement | null>(null);
  const studentNameRef = useRef("");
  const audioAbortRef = useRef<AbortController | null>(null);

  const mergeNotifications = useCallback((incoming: IncomingNotification[]) => {
    if (!incoming.length) return;
    for (const item of incoming) {
      if (dismissedIdsRef.current.has(item.id) || item.read_at) continue;
      if (!sequenceMapRef.current.has(item.id)) {
        sequenceMapRef.current.set(item.id, nextSeqRef.current);
        nextSeqRef.current += 1;
      }
    }

    setQueue((prev) => {
      const map = new Map(prev.map((item) => [item.id, item]));
      for (const item of incoming) {
        if (dismissedIdsRef.current.has(item.id) || item.read_at) continue;
        if (!map.has(item.id)) {
          map.set(item.id, item);
        }
      }
      return Array.from(map.values()).sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    });
  }, []);

  useEffect(() => {
    let active = true;
    let inFlight = false;

    const fetchUnread = async () => {
      if (!active || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const res = await fetch("/api/student/notifications", {
          cache: "no-store",
        });
        if (!res.ok || !active) return;
        const json = await res.json();
        if (typeof json.student_name === "string") {
          studentNameRef.current = json.student_name;
          setStudentName(json.student_name);
        }
        if (Array.isArray(json.notifications)) {
          mergeNotifications(json.notifications);
        }
      } catch {
        // Ignore transient network errors
      } finally {
        inFlight = false;
      }
    };

    // Initial fetch + lightweight visibility-aware polling (15s) to avoid serverless stream fan-out
    fetchUnread();
    const pollId = window.setInterval(fetchUnread, 15_000);
    const onVisibilityChange = () => {
      if (!document.hidden) {
        void fetchUnread();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(pollId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [mergeNotifications]);

  const current = queue[0] ?? null;

  useEffect(() => {
    return initAudioUnlock();
  }, []);

  const triggerNotificationAudio = useCallback(
    (notif: IncomingNotification, playToneFirst = true) => {
      audioAbortRef.current?.abort();
      const controller = new AbortController();
      audioAbortRef.current = controller;

      setAudioProvider(null);
      setAudioState("loading");

      const spokenText = buildProctorSpeechText(
        studentNameRef.current || studentName,
        notif.message
      );

      void playProctorVoice({
        notificationId: notif.id,
        spokenText,
        signal: controller.signal,
        playToneFirst,
        onStateChange: (nextState) => {
          if (!controller.signal.aborted) {
            setAudioState(nextState);
          }
        },
        onProvider: (provider) => {
          if (!controller.signal.aborted) {
            setAudioProvider(provider);
          }
        },
      });
    },
    // studentNameRef is kept in sync for immediate read without re-triggering playback
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (!current?.id) return;
    ackButtonRef.current?.focus({ preventScroll: true });
  }, [current?.id]);

  useEffect(() => {
    if (!current || acknowledging) return;
    triggerNotificationAudio(current, true);

    return () => {
      audioAbortRef.current?.abort();
      audioAbortRef.current = null;
      stopProctorVoice();
    };
    // Trigger once per active notification ID
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, acknowledging, triggerNotificationAudio]);

  useEffect(() => {
    if (!current?.id || acknowledging) return;
    const triggerVibrate = () => {
      try {
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          navigator.vibrate?.([140, 80, 140]);
        }
      } catch {
        // Ignore unsupported vibration API
      }
    };

    triggerVibrate();
    const vibrateInterval = window.setInterval(triggerVibrate, 1000);

    return () => {
      window.clearInterval(vibrateInterval);
      try {
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          navigator.vibrate?.(0);
        }
      } catch {
        // Ignore unsupported vibration API
      }
    };
  }, [current?.id, acknowledging]);

  const handleAcknowledge = async () => {
    if (!current || acknowledging) return;
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    stopProctorVoice();
    clearCachedProctorAudio(current.id);
    setAudioState("idle");
    setAudioProvider(null);
    try {
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        navigator.vibrate?.(0);
      }
    } catch {
      // Ignore unsupported vibration API
    }
    setAcknowledging(true);
    dismissedIdsRef.current.add(current.id);

    try {
      await fetch("/api/student/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: current.id }),
      });
    } catch {
      // Even if offline, dismiss from local queue so student can continue exam
    } finally {
      setQueue((prev) => prev.filter((item) => item.id !== current.id));
      setAcknowledging(false);
    }
  };

  if (!current) return null;

  const currentSeq = sequenceMapRef.current.get(current.id) ?? 1;
  const formattedIndex = String(currentSeq).padStart(2, "0");

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[3px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="student-notif-title"
      aria-describedby="student-notif-message"
    >
      <div
        key={current.id}
        className={`${
          acknowledging ? "animate-notif-settled" : "animate-notif-shake"
        } relative w-full max-w-[420px] rounded-[28px] bg-white px-5 pt-11 pb-5 shadow-[0_24px_60px_-15px_rgba(30,41,59,0.28),0_4px_16px_-4px_rgba(30,41,59,0.08)] sm:px-6 sm:pt-12 sm:pb-6`}
      >
        <RedPushpin />

        {/* Inner Rose-White Warning Note Panel */}
        <div className="rounded-[22px] border border-[#EA9A9E] bg-gradient-to-b from-[#FFF3F3] via-[#FFF9F9] to-white p-5 sm:p-6">
          {/* Top Row: Handwritten Real-Time Label + Timestamp Pill */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#DC141D]"
              />
              <span className="font-handwritten text-[22px] leading-none font-bold text-[#B91C1C]">
                {formattedIndex} · Real-Time
              </span>
              {queue.length > 1 && (
                <span className="rounded-full bg-[#FDE2E2] px-2 py-0.5 text-[11px] font-bold text-[#991B1B] tabular-nums">
                  1/{queue.length}
                </span>
              )}
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F5D0D2] bg-white px-3 py-1.5 text-xs font-semibold tracking-wide text-[#1E293B] tabular-nums shadow-[0_2px_6px_rgba(153,27,27,0.06)]">
              <Clock className="h-3.5 w-3.5 text-[#334155]" aria-hidden="true" />
              <span>{formatTimeID(current.created_at)}</span>
            </span>
          </div>

          {/* Warning Title Row */}
          <div className="mt-3.5 flex items-center gap-3">
            <WarningTriangleIcon />
            <h2
              id="student-notif-title"
              className="text-[20px] leading-tight font-extrabold tracking-tight text-[#111827] sm:text-[22px]"
            >
              Teguran dari Dosen Pengawas
            </h2>
          </div>

          {/* Sender & Exam Info */}
          <div className="mt-3.5 flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FDE2E2] text-[#B91C1C]"
            >
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold text-[#1E293B]">
              {current.sender_name}
            </span>
          </div>

          {current.exam_title && (
            <div className="mt-2.5 pl-9">
              <span className="inline-flex max-w-full items-center rounded-full bg-[#FBD5D5] px-3 py-1 text-xs font-bold text-[#991B1B]">
                Ujian: {current.exam_title}
              </span>
            </div>
          )}

          <div className="my-4 h-px w-full bg-[#F3C6C9]" aria-hidden="true" />

          {/* Warning Message Box */}
          <div
            id="student-notif-message"
            className="course-scroll max-h-[38vh] overflow-y-auto rounded-[16px] border border-[#EDA9AC] bg-[#FDECEC] px-4 py-4"
          >
            <div className="flex items-start gap-3">
              <WarningCircleIcon />
              <p className="text-[15px] leading-relaxed font-bold whitespace-pre-wrap text-[#7F1D1D]">
                {current.message}
              </p>
            </div>
          </div>

          {/* Voice Playback / Replay Strip */}
          <button
            type="button"
            onClick={() => triggerNotificationAudio(current, false)}
            disabled={audioState === "loading"}
            aria-label={
              audioState === "blocked"
                ? "Suara diblokir browser — Ketuk untuk dengar peringatan"
                : audioState === "loading"
                  ? "Menyiapkan suara peringatan"
                  : audioState === "playing"
                    ? "Memutar suara peringatan"
                    : "Putar ulang suara peringatan"
            }
            className={`mt-3 flex w-full cursor-pointer items-center justify-between gap-2 rounded-[14px] border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B91C1C] disabled:cursor-wait disabled:opacity-75 ${
              audioState === "blocked"
                ? "border-[#F59E0B] bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A]"
                : audioState === "playing"
                  ? "border-[#DC141D]/35 bg-[#FDE2E2] text-[#991B1B] hover:bg-[#FBD5D5]"
                  : "border-[#F3C6C9] bg-white text-[#7F1D1D] hover:bg-[#FFF5F5]"
            }`}
          >
            <span className="flex items-center gap-2">
              {audioState === "loading" ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#B91C1C]" aria-hidden="true" />
              ) : audioState === "playing" || audioState === "blocked" ? (
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
              )}
              <span>
                {audioState === "blocked"
                  ? "Suara diblokir browser — Ketuk untuk dengar peringatan"
                  : audioState === "loading"
                    ? "Menyiapkan suara peringatan..."
                    : audioState === "playing"
                      ? "Memutar suara peringatan..."
                      : "Putar ulang suara peringatan"}
              </span>
            </span>

            {audioProvider &&
              (audioState === "playing" || audioState === "done") && (
                <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#991B1B]">
                  {audioProvider === "gemini" ? "AI Voice" : "Suara Browser"}
                </span>
              )}
          </button>
        </div>

        {/* Acknowledge CTA Button */}
        <button
          ref={ackButtonRef}
          type="button"
          disabled={acknowledging}
          onClick={handleAcknowledge}
          className="mt-4 flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[16px] bg-gradient-to-b from-[#DC141D] to-[#C80F18] px-5 text-sm font-bold text-white shadow-[0_10px_24px_-8px_rgba(200,15,24,0.58)] transition-colors hover:from-[#C8121B] hover:to-[#AE0B13] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B91C1C] disabled:opacity-60 sm:text-[15px]"
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          <span>
            {acknowledging
              ? "Menutup..."
              : queue.length > 1
                ? "Mengerti & Pesan Berikutnya"
                : "Mengerti & Tutup"}
          </span>
        </button>
      </div>
    </div>
  );
}
