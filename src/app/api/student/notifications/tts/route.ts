import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";
import {
  getOrGenerateProctorTts,
  isGeminiTtsConfigured,
} from "@/lib/proctor-tts-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireRole("student");
  if (!auth) {
    return NextResponse.json(
      { error: "Akses khusus mahasiswa." },
      { status: 403 }
    );
  }

  let body: { notification_id?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Payload tidak valid." },
      { status: 400 }
    );
  }

  const notificationId = body.notification_id?.trim() ?? "";
  if (!isUuid(notificationId)) {
    return NextResponse.json(
      { error: "ID notifikasi tidak valid." },
      { status: 400 }
    );
  }

  const { supabase, user } = auth;
  const { data: notification } = await supabase
    .from("student_notifications")
    .select("id, message, student_id")
    .eq("id", notificationId)
    .eq("student_id", user.id)
    .maybeSingle();

  if (!notification) {
    return NextResponse.json(
      { error: "Notifikasi tidak ditemukan." },
      { status: 404 }
    );
  }

  if (!isGeminiTtsConfigured()) {
    return NextResponse.json(
      { fallback: true, reason: "unconfigured" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const result = await getOrGenerateProctorTts({
    notificationId: notification.id,
    studentId: user.id,
    studentFullName: user.full_name,
    message: notification.message,
  });

  if (!result) {
    return NextResponse.json(
      { fallback: true, reason: "provider_error" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return new NextResponse(Buffer.from(result.audio), {
    status: 200,
    headers: {
      "Content-Type": result.contentType,
      "Cache-Control": "private, max-age=600",
      "X-TTS-Provider": result.fromCache ? "gemini-cache" : "gemini",
      "X-TTS-Voice": result.voiceName,
    },
  });
}
