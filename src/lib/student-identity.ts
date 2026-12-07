export const STUDENT_AUTH_EMAIL_DOMAIN = "student.smartexam.id";

export const NIM_REGEX = /^[A-Za-z0-9._-]{6,32}$/;

export function normalizeNim(raw: unknown): string {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.trunc(raw).toString() : "";
  }
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, "");
}

export function isValidNim(nim: string): boolean {
  return NIM_REGEX.test(normalizeNim(nim));
}

export function nimToStudentEmail(nim: string): string {
  return `${normalizeNim(nim).toLowerCase()}@${STUDENT_AUTH_EMAIL_DOMAIN}`;
}

export function isSyntheticStudentEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase().endsWith(`@${STUDENT_AUTH_EMAIL_DOMAIN}`);
}
