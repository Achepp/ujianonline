import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";
import {
  buildGeminiTtsPrompt,
  buildProctorSpeechText,
  parseSampleRateFromMimeType,
  wrapPcm16MonoAsWav,
} from "@/lib/notification-speech";

export const dynamic = "force-dynamic";

const TTS_CACHE_TTL_MS = 10 * 60 * 1000;
const TTS_CACHE_MAX_ENTRIES = 50;
const PASSTHROUGH_MIME_PREFIXES = [
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/webm",
];

interface CachedTtsEntry {
  audio: Uint8Array;
  contentType: string;
  expiresAt: number;
}

const ttsCache = new Map<string, CachedTtsEntry>();

function pruneTtsCache(now: number) {
  for (const [key, entry] of ttsCache.entries()) {
    if (entry.expiresAt <= now) {
      ttsCache.delete(key);
    }
  }
  while (ttsCache.size >= TTS_CACHE_MAX_ENTRIES) {
    const oldestKey = ttsCache.keys().next().value;
    if (!oldestKey) break;
    ttsCache.delete(oldestKey);
  }
}

interface GeminiInlineData {
  data?: unknown;
  mimeType?: unknown;
}

interface GeminiResponsePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: GeminiInlineData;
      }>;
    };
  }>;
}

type GeminiTtsResult =
  | { ok: true; data: string; mimeType: string }
  | { ok: false; retryPlain: boolean; status?: number };

async function requestGeminiTtsAudio(
  model: string,
  voiceName: string,
  apiKey: string,
  text: string
): Promise<GeminiTtsResult> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      }),
    }
  );

  if (!res.ok) {
    return { ok: false, retryPlain: false, status: res.status };
  }

  const payload = (await res.json()) as GeminiResponsePayload;
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find(
    (part) =>
      typeof part?.inlineData?.data === "string" &&
      part.inlineData.data.length > 0
  );

  if (!audioPart?.inlineData || typeof audioPart.inlineData.data !== "string") {
    return { ok: false, retryPlain: true };
  }

  const mimeType =
    typeof audioPart.inlineData.mimeType === "string"
      ? audioPart.inlineData.mimeType.trim()
      : "";

  return {
    ok: true,
    data: audioPart.inlineData.data,
    mimeType,
  };
}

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

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { fallback: true, reason: "unconfigured" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const model =
    process.env.GEMINI_TTS_MODEL?.trim() || "gemini-2.5-flash-preview-tts";
  const voiceName = process.env.GEMINI_TTS_VOICE?.trim() || "Orus";
  const cacheKey = `${user.id}:${notification.id}:${voiceName}`;
  const now = Date.now();
  const cached = ttsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return new NextResponse(Buffer.from(cached.audio), {
      status: 200,
      headers: {
        "Content-Type": cached.contentType,
        "Cache-Control": "private, max-age=600",
        "X-TTS-Provider": "gemini-cache",
      },
    });
  }
  if (cached) {
    ttsCache.delete(cacheKey);
  }

  const spokenText = buildProctorSpeechText(user.full_name, notification.message);
  const prompt = buildGeminiTtsPrompt(spokenText);

  try {
    let ttsResult = await requestGeminiTtsAudio(model, voiceName, apiKey, prompt);
    if (!ttsResult.ok && ttsResult.retryPlain && prompt !== spokenText) {
      ttsResult = await requestGeminiTtsAudio(
        model,
        voiceName,
        apiKey,
        spokenText
      );
    }

    if (!ttsResult.ok) {
      console.warn(
        ttsResult.status
          ? `[proctor-tts] Gemini TTS request failed with status ${ttsResult.status}`
          : "[proctor-tts] Gemini TTS response contained no audio data"
      );
      return NextResponse.json(
        { fallback: true, reason: "provider_error" },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const rawBytes = new Uint8Array(Buffer.from(ttsResult.data, "base64"));
    if (rawBytes.byteLength === 0) {
      console.warn("[proctor-tts] Gemini TTS returned empty audio payload");
      return NextResponse.json(
        { fallback: true, reason: "provider_error" },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const rawMime = ttsResult.mimeType;
    const lowerMime = rawMime.toLowerCase();
    const isPassthrough = PASSTHROUGH_MIME_PREFIXES.some((prefix) =>
      lowerMime.startsWith(prefix)
    );

    let audioBytes: Uint8Array;
    let contentType: string;

    if (isPassthrough) {
      audioBytes = rawBytes;
      contentType = rawMime.split(";")[0].trim() || "audio/wav";
    } else {
      const sampleRate = parseSampleRateFromMimeType(rawMime, 24000);
      audioBytes = wrapPcm16MonoAsWav(rawBytes, sampleRate);
      contentType = "audio/wav";
    }

    pruneTtsCache(Date.now());
    ttsCache.set(cacheKey, {
      audio: audioBytes,
      contentType,
      expiresAt: Date.now() + TTS_CACHE_TTL_MS,
    });

    return new NextResponse(Buffer.from(audioBytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=600",
        "X-TTS-Provider": "gemini",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown";
    console.warn(`[proctor-tts] Gemini TTS error: ${message}`);
    return NextResponse.json(
      { fallback: true, reason: "provider_error" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
