import {
  buildGeminiTtsPrompt,
  buildProctorSpeechText,
  parseSampleRateFromMimeType,
  wrapPcm16MonoAsWav,
} from "@/lib/notification-speech";

const TTS_CACHE_TTL_MS = 10 * 60 * 1000;
const TTS_CACHE_MAX_ENTRIES = 50;
const GEMINI_TTS_TIMEOUT_MS = 45_000;
const PASSTHROUGH_MIME_PREFIXES = [
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/webm",
];

export interface GeneratedTtsAudio {
  audio: Uint8Array;
  contentType: string;
  voiceName: string;
  fromCache: boolean;
}

interface CachedTtsEntry {
  audio: Uint8Array;
  contentType: string;
  voiceName: string;
  expiresAt: number;
}

interface ProctorTtsStore {
  cache: Map<string, CachedTtsEntry>;
  inFlight: Map<string, Promise<GeneratedTtsAudio | null>>;
}

const globalForTts = globalThis as unknown as {
  __smartExamProctorTtsStore?: ProctorTtsStore;
};

function getStore(): ProctorTtsStore {
  if (!globalForTts.__smartExamProctorTtsStore) {
    globalForTts.__smartExamProctorTtsStore = {
      cache: new Map<string, CachedTtsEntry>(),
      inFlight: new Map<string, Promise<GeneratedTtsAudio | null>>(),
    };
  }
  return globalForTts.__smartExamProctorTtsStore;
}

function pruneTtsCache(cache: Map<string, CachedTtsEntry>, now: number) {
  for (const [key, entry] of cache.entries()) {
    if (entry.expiresAt <= now) {
      cache.delete(key);
    }
  }
  while (cache.size >= TTS_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    cache.delete(oldestKey);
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
      signal: AbortSignal.timeout(GEMINI_TTS_TIMEOUT_MS),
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

export function isGeminiTtsConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export interface ProctorTtsParams {
  notificationId: string;
  studentId: string;
  studentFullName: string;
  message: string;
}

/**
 * Generates or retrieves cached Gemini TTS audio, deduplicating concurrent requests
 * (for example, between lecturer pre-warming and student popup playback).
 */
export async function getOrGenerateProctorTts(
  params: ProctorTtsParams
): Promise<GeneratedTtsAudio | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model =
    process.env.GEMINI_TTS_MODEL?.trim() || "gemini-2.5-flash-preview-tts";
  const voiceName = process.env.GEMINI_TTS_VOICE?.trim() || "Orus";
  const cacheKey = `${params.studentId}:${params.notificationId}:${voiceName}`;

  const store = getStore();
  const now = Date.now();
  const cached = store.cache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      audio: cached.audio,
      contentType: cached.contentType,
      voiceName: cached.voiceName,
      fromCache: true,
    };
  }
  if (cached) {
    store.cache.delete(cacheKey);
  }

  const existing = store.inFlight.get(cacheKey);
  if (existing) {
    const pending = await existing;
    return pending ? { ...pending, fromCache: false } : null;
  }

  const spokenText = buildProctorSpeechText(
    params.studentFullName,
    params.message
  );
  const prompt = buildGeminiTtsPrompt(spokenText);

  const taskPromise = (async (): Promise<GeneratedTtsAudio | null> => {
    try {
      let ttsResult = await requestGeminiTtsAudio(
        model,
        voiceName,
        apiKey,
        prompt
      );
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
        return null;
      }

      const rawBytes = new Uint8Array(Buffer.from(ttsResult.data, "base64"));
      if (rawBytes.byteLength === 0) {
        console.warn("[proctor-tts] Gemini TTS returned empty audio payload");
        return null;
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

      pruneTtsCache(store.cache, Date.now());
      store.cache.set(cacheKey, {
        audio: audioBytes,
        contentType,
        voiceName,
        expiresAt: Date.now() + TTS_CACHE_TTL_MS,
      });

      return {
        audio: audioBytes,
        contentType,
        voiceName,
        fromCache: false,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown";
      console.warn(`[proctor-tts] Gemini TTS error: ${message}`);
      return null;
    } finally {
      store.inFlight.delete(cacheKey);
    }
  })();

  store.inFlight.set(cacheKey, taskPromise);
  return taskPromise;
}

/**
 * Starts Gemini TTS audio generation in the background without blocking the caller.
 */
export function warmProctorTtsCache(params: ProctorTtsParams): void {
  if (!isGeminiTtsConfigured() || !params.studentFullName?.trim()) {
    return;
  }
  void getOrGenerateProctorTts(params).catch(() => {});
}
