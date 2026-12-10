"use client";

export type ProctorAudioState = "loading" | "playing" | "blocked" | "done";
export type ProctorAudioProvider = "gemini" | "browser" | null;

export interface PlayProctorVoiceOptions {
  notificationId: string;
  spokenText: string;
  signal?: AbortSignal;
  playToneFirst?: boolean;
  onStateChange?: (state: ProctorAudioState) => void;
  onProvider?: (provider: ProctorAudioProvider) => void;
}

interface CachedClientAudio {
  buffer: ArrayBuffer;
  mimeType: string;
}

const CLIENT_CACHE_MAX_ENTRIES = 20;
const TONE_DURATION_MS = 360;

let audioCtx: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeAudioElement: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeSpeakTimer: number | null = null;
let activeSpeechUtterance: SpeechSynthesisUtterance | null = null;

const clientAudioCache = new Map<string, CachedClientAudio>();

function getAudioContextClass(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    webkitAudioContext?: typeof AudioContext;
  };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (audioCtx && audioCtx.state !== "closed") {
    return audioCtx;
  }
  const Ctx = getAudioContextClass();
  if (!Ctx) return null;
  try {
    audioCtx = new Ctx();
    return audioCtx;
  } catch {
    return null;
  }
}

function isContextRunning(ctx: AudioContext): boolean {
  return ctx.state === "running";
}

async function ensureAudioContextRunning(timeoutMs = 150): Promise<AudioContext | null> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return null;
  if (isContextRunning(ctx)) return ctx;

  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    return null;
  }

  return isContextRunning(ctx) ? ctx : null;
}

function cacheClientAudio(
  notificationId: string,
  buffer: ArrayBuffer,
  mimeType: string
) {
  if (clientAudioCache.size >= CLIENT_CACHE_MAX_ENTRIES) {
    const oldestKey = clientAudioCache.keys().next().value;
    if (oldestKey) {
      clientAudioCache.delete(oldestKey);
    }
  }
  clientAudioCache.set(notificationId, {
    buffer: buffer.slice(0),
    mimeType,
  });
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function pickIndonesianVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  try {
    const voices = window.speechSynthesis.getVoices();
    const idVoices = voices.filter((v) =>
      v.lang.toLowerCase().startsWith("id")
    );
    if (idVoices.length === 0) return null;

    const preferredMale = idVoices.find((v) => {
      const name = v.name.toLowerCase();
      return name.includes("ardi") || name.includes("male");
    });
    if (preferredMale) return preferredMale;

    const preferred = idVoices.find((v) => {
      const name = v.name.toLowerCase();
      return name.includes("google") || name.includes("microsoft");
    });
    return preferred ?? idVoices[0];
  } catch {
    return null;
  }
}

function isNotAllowedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String((err as { name?: unknown }).name) : "";
  return name === "NotAllowedError";
}

/**
 * Unlocks Web Audio & warms up SpeechSynthesis voices on the user's first page gesture.
 */
export function initAudioUnlock(): () => void {
  if (typeof window === "undefined") return () => {};

  const events: Array<keyof WindowEventMap> = [
    "pointerdown",
    "keydown",
    "touchstart",
    "click",
  ];
  let detached = false;

  const detachGestureListeners = () => {
    if (detached) return;
    detached = true;
    for (const eventName of events) {
      window.removeEventListener(eventName, handleGesture);
    }
  };

  const warmVoices = () => {
    try {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.getVoices();
      }
    } catch {
      // Ignore unsupported speechSynthesis
    }
  };

  const handleGesture = () => {
    warmVoices();
    const ctx = getOrCreateAudioContext();
    if (!ctx) {
      detachGestureListeners();
      return;
    }
    if (ctx.state === "running") {
      detachGestureListeners();
      return;
    }
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === "running") {
          detachGestureListeners();
        }
      })
      .catch(() => {
        // Keep listeners attached until a valid user gesture succeeds
      });
  };

  for (const eventName of events) {
    window.addEventListener(eventName, handleGesture, { passive: true });
  }

  let hasVoicesListener = false;
  try {
    if ("speechSynthesis" in window) {
      warmVoices();
      window.speechSynthesis.addEventListener("voiceschanged", warmVoices);
      hasVoicesListener = true;
    }
  } catch {
    // Ignore unsupported voiceschanged listener
  }

  return () => {
    detachGestureListeners();
    if (hasVoicesListener) {
      try {
        window.speechSynthesis.removeEventListener("voiceschanged", warmVoices);
      } catch {
        // Ignore cleanup failure
      }
    }
  };
}

/**
 * Stops any currently playing proctor alert tone, audio stream, or browser speech.
 */
export function stopProctorVoice(): void {
  if (typeof window !== "undefined" && activeSpeakTimer !== null) {
    window.clearTimeout(activeSpeakTimer);
    activeSpeakTimer = null;
  }

  if (activeBufferSource) {
    try {
      activeBufferSource.onended = null;
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // Ignore already stopped source
    }
    activeBufferSource = null;
  }

  if (activeAudioElement) {
    try {
      activeAudioElement.onended = null;
      activeAudioElement.onerror = null;
      activeAudioElement.pause();
      activeAudioElement.src = "";
    } catch {
      // Ignore cleanup failure
    }
    activeAudioElement = null;
  }

  if (activeObjectUrl) {
    try {
      URL.revokeObjectURL(activeObjectUrl);
    } catch {
      // Ignore revoke failure
    }
    activeObjectUrl = null;
  }

  if (activeSpeechUtterance) {
    activeSpeechUtterance.onstart = null;
    activeSpeechUtterance.onend = null;
    activeSpeechUtterance.onerror = null;
    activeSpeechUtterance = null;
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore unsupported speechSynthesis
    }
  }
}

/**
 * Clears cached TTS audio bytes for a dismissed notification.
 */
export function clearCachedProctorAudio(notificationId: string): void {
  clientAudioCache.delete(notificationId);
}

/**
 * Plays a crisp 2-beep Web Audio alert chime immediately without network latency.
 */
export async function playProctorAlertTone(): Promise<boolean> {
  const ctx = await ensureAudioContextRunning(150);
  if (!ctx) return false;

  try {
    const now = ctx.currentTime;
    const scheduleTone = (freq: number, startOffset: number, duration: number) => {
      const oscSine = ctx.createOscillator();
      const oscTriangle = ctx.createOscillator();
      const gain = ctx.createGain();

      oscSine.type = "sine";
      oscSine.frequency.setValueAtTime(freq, now + startOffset);

      oscTriangle.type = "triangle";
      oscTriangle.frequency.setValueAtTime(freq, now + startOffset);

      const t0 = now + startOffset;
      const tEnd = t0 + duration;

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.22, t0 + 0.015);
      gain.gain.setValueAtTime(0.22, Math.max(t0 + 0.015, tEnd - 0.03));
      gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      oscSine.connect(gain);
      oscTriangle.connect(gain);
      gain.connect(ctx.destination);

      oscSine.start(t0);
      oscTriangle.start(t0);
      oscSine.stop(tEnd + 0.01);
      oscTriangle.stop(tEnd + 0.01);
    };

    scheduleTone(880, 0, 0.13);
    scheduleTone(1174.66, 0.17, 0.17);
    return true;
  } catch {
    return false;
  }
}

async function playAudioBufferViaWebAudio(
  ctx: AudioContext,
  arrayBuffer: ArrayBuffer,
  signal?: AbortSignal,
  onStarted?: () => void
): Promise<boolean> {
  // decodeAudioData detaches the passed buffer, so always pass a copy
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  if (signal?.aborted) return true;

  return new Promise<boolean>((resolve) => {
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(ctx.destination);
    activeBufferSource = source;

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      if (activeBufferSource === source) {
        activeBufferSource = null;
      }
      resolve(ok);
    };

    const onAbort = () => {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore stop errors
      }
      finish(true);
    };

    source.onended = () => {
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      finish(true);
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      source.start(0);
      onStarted?.();
    } catch {
      finish(false);
    }
  });
}

async function playAudioBufferViaElement(
  arrayBuffer: ArrayBuffer,
  mimeType: string,
  signal?: AbortSignal,
  onStarted?: () => void
): Promise<"ended" | "blocked" | "error"> {
  const blob = new Blob([arrayBuffer], { type: mimeType || "audio/wav" });
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  activeAudioElement = audio;
  activeObjectUrl = objectUrl;

  return new Promise<"ended" | "blocked" | "error">((resolve) => {
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      if (activeObjectUrl === objectUrl) {
        URL.revokeObjectURL(objectUrl);
        activeObjectUrl = null;
      }
    };
    const finish = (outcome: "ended" | "blocked" | "error") => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    const onAbort = () => {
      try {
        audio.pause();
        audio.src = "";
      } catch {
        // Ignore abort errors
      }
      finish("ended");
    };

    audio.onended = () => finish("ended");
    audio.onerror = () => finish("error");
    signal?.addEventListener("abort", onAbort, { once: true });

    void audio
      .play()
      .then(() => {
        if (signal?.aborted) {
          finish("ended");
          return;
        }
        onStarted?.();
      })
      .catch((err) => {
        if (signal?.aborted) {
          finish("ended");
          return;
        }
        finish(isNotAllowedError(err) ? "blocked" : "error");
      });
  });
}

async function speakWithBrowserTts(
  spokenText: string,
  tonePlayed: boolean,
  signal: AbortSignal | undefined,
  onStateChange?: (state: ProctorAudioState) => void,
  onProvider?: (provider: ProctorAudioProvider) => void
): Promise<void> {
  if (signal?.aborted) return;

  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onStateChange?.(tonePlayed ? "done" : "blocked");
    return;
  }

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = (nextState?: ProctorAudioState) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      if (activeSpeakTimer !== null) {
        window.clearTimeout(activeSpeakTimer);
        activeSpeakTimer = null;
      }
      activeSpeechUtterance = null;
      if (!signal?.aborted && nextState) {
        onStateChange?.(nextState);
      }
      resolve();
    };

    const onAbort = () => {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel failure
      }
      finish();
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    const utterance = new SpeechSynthesisUtterance(spokenText);
    activeSpeechUtterance = utterance;
    utterance.lang = "id-ID";
    utterance.rate = 1.0;
    utterance.pitch = 0.9;
    utterance.volume = 1.0;

    const idVoice = pickIndonesianVoice();
    if (idVoice) {
      utterance.voice = idVoice;
    }

    utterance.onstart = () => {
      if (signal?.aborted) return;
      onProvider?.("browser");
      onStateChange?.("playing");
    };

    utterance.onend = () => {
      finish("done");
    };

    utterance.onerror = (event) => {
      if (event.error === "not-allowed") {
        finish("blocked");
      } else {
        finish("done");
      }
    };

    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancel failure
    }

    // Small delay prevents Chrome from swallowing speak() right after cancel()
    activeSpeakTimer = window.setTimeout(() => {
      activeSpeakTimer = null;
      if (signal?.aborted || settled) {
        finish();
        return;
      }
      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        finish(tonePlayed ? "done" : "blocked");
      }
    }, 60);
  });
}

/**
 * Plays an instant alert chime followed by Gemini Cloud TTS (or Indonesian Browser TTS fallback).
 */
export async function playProctorVoice(
  options: PlayProctorVoiceOptions
): Promise<void> {
  const {
    notificationId,
    spokenText,
    signal,
    playToneFirst = true,
    onStateChange,
    onProvider,
  } = options;

  stopProctorVoice();
  if (signal?.aborted) return;

  let tonePlayed = false;
  const toneStartedAt = performance.now();

  if (playToneFirst) {
    tonePlayed = await playProctorAlertTone();
    if (signal?.aborted) return;
  }

  let cached = clientAudioCache.get(notificationId) ?? null;

  if (!cached) {
    onStateChange?.("loading");
    try {
      const res = await fetch("/api/student/notifications/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notification_id: notificationId }),
        signal,
      });

      if (signal?.aborted) return;

      const contentType = res.headers.get("content-type") ?? "";
      if (res.ok && contentType.toLowerCase().startsWith("audio/")) {
        const buffer = await res.arrayBuffer();
        if (signal?.aborted) return;
        if (buffer.byteLength > 0) {
          cacheClientAudio(notificationId, buffer, contentType);
          cached = clientAudioCache.get(notificationId) ?? null;
        }
      }
    } catch {
      if (signal?.aborted) return;
    }
  }

  if (playToneFirst && tonePlayed) {
    const elapsed = performance.now() - toneStartedAt;
    const remaining = TONE_DURATION_MS - elapsed;
    if (remaining > 0) {
      await waitMs(remaining, signal);
      if (signal?.aborted) return;
    }
  }

  if (cached) {
    const ctx = await ensureAudioContextRunning(100);
    if (signal?.aborted) return;

    if (ctx && ctx.state === "running") {
      try {
        const played = await playAudioBufferViaWebAudio(
          ctx,
          cached.buffer,
          signal,
          () => {
            if (!signal?.aborted) {
              onProvider?.("gemini");
              onStateChange?.("playing");
            }
          }
        );
        if (signal?.aborted) return;
        if (played) {
          onStateChange?.("done");
          return;
        }
      } catch {
        if (signal?.aborted) return;
      }
    }

    const elementOutcome = await playAudioBufferViaElement(
      cached.buffer,
      cached.mimeType,
      signal,
      () => {
        if (!signal?.aborted) {
          onProvider?.("gemini");
          onStateChange?.("playing");
        }
      }
    );
    if (signal?.aborted) return;

    if (elementOutcome === "ended") {
      onStateChange?.("done");
      return;
    }

    if (elementOutcome === "blocked") {
      onProvider?.("gemini");
      onStateChange?.("blocked");
      return;
    }
  }

  await speakWithBrowserTts(
    spokenText,
    tonePlayed,
    signal,
    onStateChange,
    onProvider
  );
}
