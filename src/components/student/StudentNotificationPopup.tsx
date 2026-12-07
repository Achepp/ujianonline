"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Check, Clock, UserCheck } from "lucide-react";
import { formatTimeID } from "@/lib/utils";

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

export function StudentNotificationPopup() {
  const [queue, setQueue] = useState<IncomingNotification[]>([]);
  const [acknowledging, setAcknowledging] = useState(false);
  const dismissedIdsRef = useRef<Set<string>>(new Set());

  const mergeNotifications = useCallback((incoming: IncomingNotification[]) => {
    if (!incoming.length) return;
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

    const fetchUnread = async () => {
      try {
        const res = await fetch("/api/student/notifications", {
          cache: "no-store",
        });
        if (!res.ok || !active) return;
        const json = await res.json();
        if (Array.isArray(json.notifications)) {
          mergeNotifications(json.notifications);
        }
      } catch {
        // Ignore transient network errors
      }
    };

    // Real-time SSE connection
    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource("/api/student/notifications/stream");

      eventSource.addEventListener("init", (evt) => {
        if (!active) return;
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as {
            notifications?: IncomingNotification[];
          };
          if (Array.isArray(parsed.notifications)) {
            mergeNotifications(parsed.notifications);
          }
        } catch {
          // Ignore malformed event
        }
      });

      eventSource.addEventListener("notification", (evt) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(
            (evt as MessageEvent).data
          ) as IncomingNotification;
          if (parsed && parsed.id) {
            mergeNotifications([parsed]);
          }
        } catch {
          // Ignore malformed event
        }
      });
    } catch {
      // Fallback polling below handles environments without EventSource
    }

    // Initial fetch + lightweight fallback polling every 3s for reliability
    fetchUnread();
    const pollId = window.setInterval(fetchUnread, 3000);

    return () => {
      active = false;
      window.clearInterval(pollId);
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [mergeNotifications]);

  const current = queue[0] ?? null;

  const handleAcknowledge = async () => {
    if (!current || acknowledging) return;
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

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[3px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="student-notif-title"
      aria-describedby="student-notif-message"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-[#DCE2FF] bg-white shadow-[0_28px_70px_-18px_rgba(29,42,135,0.45)]">
        {/* Top Accent Header */}
        <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#5B6AF5] to-[#6675F7] px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/20">
              <BellRing className="h-5 w-5 text-white" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                Notifikasi Real-Time
              </p>
              <h2 id="student-notif-title" className="text-base font-extrabold">
                Pesan dari Dosen Pengawas
              </h2>
            </div>
          </div>

          {queue.length > 1 && (
            <span className="shrink-0 rounded-full bg-white/20 px-2.5 py-1 text-xs font-bold">
              1 / {queue.length}
            </span>
          )}
        </div>

        {/* Body */}
        <div className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52607A]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E293B]">
              <UserCheck className="h-3.5 w-3.5 text-[#6675F7]" />
              {current.sender_name}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-[#7A87A1]" />
              {formatTimeID(current.created_at)}
            </span>
          </div>

          {current.exam_title && (
            <p className="mt-1 text-xs font-medium text-[#64748B]">
              Ujian: {current.exam_title}
            </p>
          )}

          <div
            id="student-notif-message"
            className="mt-4 rounded-2xl border border-[#E6EBFA] bg-[#F7F9FF] p-4 text-sm leading-relaxed font-medium whitespace-pre-wrap text-[#1E293B]"
          >
            {current.message}
          </div>

          <button
            type="button"
            disabled={acknowledging}
            onClick={handleAcknowledge}
            className="mt-5 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#6675F7] px-5 text-sm font-bold text-white shadow-[0_12px_24px_-10px_rgba(102,117,247,0.8)] transition-colors hover:bg-[#5363EA] disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
            <span>
              {acknowledging
                ? "Menutup..."
                : queue.length > 1
                  ? "Mengerti & Lihat Pesan Berikutnya"
                  : "Mengerti & Tutup"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
