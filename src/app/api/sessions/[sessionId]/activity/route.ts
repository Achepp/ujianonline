import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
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
  ]),
  activity_details: z.record(z.string(), z.unknown()).optional().default({}),
});

function computeSeverity(
  type: z.infer<typeof activitySchema>["activity_type"],
  previousLeaveCount: number
): ActivitySeverity {
  if (type === "context_menu" || type === "tab_returned") return "low";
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
  const auth = await requireRole("student");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus mahasiswa." }, { status: 403 });
  }
  const { sessionId } = await context.params;
  if (!isUuid(sessionId)) {
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  try {
    const body = await request.json();
    const parsed = activitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Format aktivitas tidak valid." },
        { status: 400 }
      );
    }

    const { supabase, user } = auth;
    const { data: examSession } = await supabase
      .from("exam_sessions")
      .select("id, status")
      .eq("id", sessionId)
      .eq("student_id", user.id)
      .maybeSingle();

    if (!examSession) {
      return NextResponse.json(
        { error: "Sesi ujian tidak ditemukan." },
        { status: 404 }
      );
    }

    if (
      examSession.status === "submitted" ||
      examSession.status === "time_expired"
    ) {
      return NextResponse.json({ ok: true, ignored: true });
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

    if (
      parsed.data.activity_type === "tab_switched" ||
      parsed.data.activity_type === "window_blur"
    ) {
      await supabase
        .from("exam_sessions")
        .update({ status: "inactive" })
        .eq("id", sessionId);
    } else if (parsed.data.activity_type === "tab_returned") {
      await supabase
        .from("exam_sessions")
        .update({ status: "active", last_active_at: nowIso })
        .eq("id", sessionId);
    }

    if (parsed.data.activity_type !== "tab_returned") {
      await supabase.from("activity_logs").insert({
        session_id: sessionId,
        activity_type: parsed.data.activity_type,
        activity_details: parsed.data.activity_details,
        occurred_at: nowIso,
        severity,
      });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Gagal mencatat aktivitas." },
      { status: 500 }
    );
  }
}
