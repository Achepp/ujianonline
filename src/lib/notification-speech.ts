/**
 * Pure speech text formatting and WAV encoding helpers for proctor warning audio.
 * Safe to import in both server routes and client components.
 */

const GENERIC_NAMES = new Set(["pengguna", "mahasiswa", "student"]);
const ABBREVIATED_PREFIXES = new Set([
  "m",
  "m.",
  "muh",
  "muh.",
  "moh",
  "moh.",
  "dr",
  "dr.",
]);

function stripEdgePunctuation(value: string): string {
  return value.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts a student's callable first name from their full profile name.
 */
export function extractStudentFirstName(fullName?: string | null): string {
  if (!fullName) return "";
  const normalized = fullName
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+/u, "");
  if (!normalized) return "";
  if (GENERIC_NAMES.has(normalized.toLowerCase())) return "";

  const tokens = normalized.split(" ").filter(Boolean);
  if (tokens.length === 0) return "";

  const firstRaw = tokens[0];
  if (
    ABBREVIATED_PREFIXES.has(firstRaw.toLowerCase()) &&
    tokens.length > 1
  ) {
    const second = stripEdgePunctuation(tokens[1]);
    if (second && !GENERIC_NAMES.has(second.toLowerCase())) {
      return second;
    }
  }

  const first = stripEdgePunctuation(firstRaw);
  if (!first || GENERIC_NAMES.has(first.toLowerCase())) return "";
  return first;
}

/**
 * Builds the spoken warning sentence, addressing the student by first name
 * unless their name already appears near the beginning of the message.
 */
export function buildProctorSpeechText(
  studentFullName: string | null | undefined,
  message: string
): string {
  let cleanMessage = message.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (cleanMessage.length > 320) {
    const sliced = cleanMessage.slice(0, 320);
    const lastSpace = sliced.lastIndexOf(" ");
    cleanMessage = (lastSpace > 200 ? sliced.slice(0, lastSpace) : sliced).trim();
  }

  const firstName = extractStudentFirstName(studentFullName);

  if (!cleanMessage) {
    return firstName
      ? `Hey ${firstName}, ada peringatan dari dosen pengawas.`
      : "Ada peringatan dari dosen pengawas.";
  }

  if (!firstName) {
    return cleanMessage;
  }

  const head = cleanMessage.slice(0, 50);
  const nameRegex = new RegExp(`\\b${escapeRegExp(firstName)}\\b`, "i");
  if (nameRegex.test(head)) {
    return cleanMessage;
  }

  return `Hey ${firstName}, ${cleanMessage}`;
}

/**
 * Formats the spoken text with an explicit Gemini TTS style directive.
 */
export function buildGeminiTtsPrompt(spokenText: string): string {
  return `Say with a deep, firm, authoritative male voice in Indonesian like a strict exam proctor: ${spokenText}`;
}

/**
 * Extracts a valid PCM sample rate from a MIME type string (e.g. `audio/L16;codec=pcm;rate=24000`).
 */
export function parseSampleRateFromMimeType(
  mimeType: string | undefined,
  fallback = 24000
): number {
  if (!mimeType) return fallback;
  const match = /rate=(\d+)/i.exec(mimeType);
  if (!match) return fallback;
  const parsed = Number.parseInt(match[1], 10);
  if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
    return parsed;
  }
  return fallback;
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM bytes in a 44-byte RIFF/WAVE header.
 */
export function wrapPcm16MonoAsWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000
): Uint8Array {
  const dataLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const wav = new Uint8Array(44 + dataLength);
  const view = new DataView(wav.buffer);

  // RIFF chunk descriptor
  view.setUint8(0, 0x52); // R
  view.setUint8(1, 0x49); // I
  view.setUint8(2, 0x46); // F
  view.setUint8(3, 0x46); // F
  view.setUint32(4, 36 + dataLength, true);
  view.setUint8(8, 0x57); // W
  view.setUint8(9, 0x41); // A
  view.setUint8(10, 0x56); // V
  view.setUint8(11, 0x45); // E

  // fmt sub-chunk
  view.setUint8(12, 0x66); // f
  view.setUint8(13, 0x6d); // m
  view.setUint8(14, 0x74); // t
  view.setUint8(15, 0x20); // space
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate = SampleRate * NumChannels * BitsPerSample/8
  view.setUint16(32, 2, true); // BlockAlign = NumChannels * BitsPerSample/8
  view.setUint16(34, 16, true); // BitsPerSample = 16

  // data sub-chunk
  view.setUint8(36, 0x64); // d
  view.setUint8(37, 0x61); // a
  view.setUint8(38, 0x74); // t
  view.setUint8(39, 0x61); // a
  view.setUint32(40, dataLength, true);

  wav.set(pcmBytes.subarray(0, dataLength), 44);
  return wav;
}
