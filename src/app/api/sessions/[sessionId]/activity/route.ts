import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { logEvent, recordApiMetric } from "@/lib/logger";
import { isUuid } from "@/lib/supabase/server";
import type { ActivitySeverity } from "@/types/database";

const activitySchema = z.object({
  activity_type: z.enum([
    "copy_detected",
    "paste_detected",
    "cut_detected",
    "context_menu",
    "drag_drop",
    "tab_switched",
    "window_blur",
    "fullscreen_exited",
    "tab_returned",
    "heartbeat",
  ]),
  activity_details: z.record(z.string(), z.unknown()).optional().default({}),
});

function computeSeverity(
  type: z.infer<typeof activitySchema>["activity_type"],
  previousLeaveCount: number
): ActivitySeverity {
  if (type === "context_menu" || type === "tab_returned" || type === "heartbeat") {
    return "low";
  }
  if (
    type === "copy_detected" ||
    type === "paste_detected" ||
    type === "cut_detected" ||
    type === "drag_drop"
  ) {
    return "medium";
  }
  if (type === "fullscreen_exited") return "high";
  if (type === "tab_switched" || type === "window_blur") {
    return previousLeaveCount >= 1 ? "high" : "medium";
  }
  return "low";
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const startedAt = performance.now();
  const auth = await requireRole("student");
  if (!auth) {
    recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, false);
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { sessionId } = await context.params;
  if (!isUuid(sessionId)) {
    recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  try {
    const body = await request.json();
    const parsed = activitySchema.safeParse(body);
    if (!parsed.success) {
      recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Format aktivitas tidak valid." },
        { status: 400 }
      );
    }

    const serializedDetails = JSON.stringify(parsed.data.activity_details);
    const safeDetails =
      serializedDetails.length <= 4096
        ? parsed.data.activity_details
        : { truncated: true };

    const { supabase, user } = auth;
    const { data: examSession } = await supabase
      .from("exam_sessions")
      .select("id, status, expires_at")
      .eq("id", sessionId)
      .eq("student_id", user.id)
      .maybeSingle();

    if (!examSession) {
      recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Sesi ujian tidak ditemukan." },
        { status: 404 }
      );
    }

    if (
      examSession.status === "submitted" ||
      examSession.status === "time_expired"
    ) {
      recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, true);
      return NextResponse.json({ ok: true, ignored: true });
    }

    const isReturnOrHeartbeat =
      parsed.data.activity_type === "tab_returned" ||
      parsed.data.activity_type === "heartbeat";

    if (isReturnOrHeartbeat) {
      const expiresMs = new Date(String(examSession.expires_at)).getTime();
      if (!Number.isFinite(expiresMs) || Date.now() >= expiresMs) {
        recordApiMetric(
          "/api/sessions/[sessionId]/activity",
          performance.now() - startedAt,
          true
        );
        return NextResponse.json({ ok: true, expired: true });
      }
    }

    let previousLeaves = 0;
    if (
      parsed.data.activity_type === "tab_switched" ||
      parsed.data.activity_type === "window_blur"
    ) {
      const { data: leaveCount } = await supabase.rpc(
        "count_session_leave_activities",
        { p_session_id: sessionId }
      );
      previousLeaves = Number(leaveCount ?? 0);
    }

    const severity = computeSeverity(parsed.data.activity_type, previousLeaves);
    const nowIso = new Date().toISOString();

    const ops: Array<PromiseLike<unknown>> = [];

    if (
      parsed.data.activity_type === "tab_switched" ||
      parsed.data.activity_type === "window_blur"
    ) {
      ops.push(
        supabase
          .from("exam_sessions")
          .update({ status: "inactive" })
          .eq("id", sessionId)
      );
    } else if (isReturnOrHeartbeat) {
      ops.push(
        supabase
          .from("exam_sessions")
          .update({ status: "active", last_active_at: nowIso })
          .eq("id", sessionId)
      );
    }

    if (!isReturnOrHeartbeat) {
      ops.push(
        supabase.from("activity_logs").insert({
          session_id: sessionId,
          activity_type: parsed.data.activity_type,
          activity_details: safeDetails,
          occurred_at: nowIso,
          severity,
        })
      );
    }

    await Promise.all(ops);

    recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, true);
    return NextResponse.json({ ok: true });
  } catch (err) {
    logEvent("error", "api_error", "Activity logging failed", {
      session_id: sessionId,
      error: err instanceof Error ? err.message : "unknown",
    });
    recordApiMetric("/api/sessions/[sessionId]/activity", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Gagal mencatat aktivitas." },
      { status: 500 }
    );
  }
}
