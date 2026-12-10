import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PublicUser, UserRole } from "@/types/database";

const COURSE_COOKIE_NAME = "smart_exam_course_id";
const PROFILE_CACHE_TTL_MS = 60_000;
const PROFILE_CACHE_MAX_ENTRIES = 500;

const profileCache = new Map<
  string,
  { profile: PublicUser; expiresAt: number }
>();

export function invalidateUserProfileCache(userId?: string) {
  if (!userId) {
    profileCache.clear();
    return;
  }
  profileCache.delete(userId);
}

function cacheUserProfile(profile: PublicUser) {
  if (profileCache.size >= PROFILE_CACHE_MAX_ENTRIES) {
    const oldestKey = profileCache.keys().next().value;
    if (oldestKey) profileCache.delete(oldestKey);
  }
  profileCache.set(profile.id, {
    profile,
    expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
  });
}

export async function setSelectedCourseCookie(courseId?: string) {
  const cookieStore = await cookies();
  if (!courseId) {
    cookieStore.delete(COURSE_COOKIE_NAME);
    return;
  }
  cookieStore.set(COURSE_COOKIE_NAME, courseId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
}

export async function clearSelectedCourseCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(COURSE_COOKIE_NAME);
}

export interface AuthUserIdentity {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}

export function isMissingAvatarColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    Boolean(error.message?.toLowerCase().includes("avatar_url"))
  );
}

function extractMetadataAvatarUrl(
  meta: Record<string, unknown> | undefined
): string | null {
  const raw = meta?.avatar_url;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function ensureUserProfile(
  supabase: SupabaseClient,
  authUser: AuthUserIdentity
): Promise<PublicUser | null> {
  const cached = profileCache.get(authUser.id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.profile;
  }

  const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
  const metadataAvatarUrl = extractMetadataAvatarUrl(meta);

  const { data: existing, error: fetchError } = await supabase
    .from("users")
    .select("id, full_name, email, role, student_number, avatar_url, created_at")
    .eq("id", authUser.id)
    .maybeSingle();

  if (existing) {
    const row = existing as PublicUser;
    const profile: PublicUser = {
      ...row,
      avatar_url: row.avatar_url ?? null,
    };
    cacheUserProfile(profile);
    return profile;
  }

  if (fetchError && isMissingAvatarColumnError(fetchError)) {
    const { data: legacyExisting, error: legacyFetchError } = await supabase
      .from("users")
      .select("id, full_name, email, role, student_number, created_at")
      .eq("id", authUser.id)
      .maybeSingle();

    if (legacyExisting) {
      const profile: PublicUser = {
        ...(legacyExisting as PublicUser),
        avatar_url: metadataAvatarUrl,
      };
      cacheUserProfile(profile);
      return profile;
    }

    if (legacyFetchError && legacyFetchError.code === "42P01") {
      return null;
    }
  }

  if (fetchError && fetchError.code === "42P01") {
    return null;
  }

  const role: UserRole = meta.role === "lecturer" ? "lecturer" : "student";
  const email = (authUser.email ?? "").toLowerCase();
  const fullName =
    typeof meta.full_name === "string" && meta.full_name.trim()
      ? meta.full_name.trim()
      : email.split("@")[0] || "Pengguna";
  const studentNumber =
    typeof meta.student_number === "string" && meta.student_number.trim()
      ? meta.student_number.trim()
      : null;

  const { data: created, error: upsertError } = await supabase
    .from("users")
    .upsert(
      {
        id: authUser.id,
        full_name: fullName,
        email,
        role,
        student_number: studentNumber,
        avatar_url: metadataAvatarUrl,
      },
      { onConflict: "id" }
    )
    .select("id, full_name, email, role, student_number, avatar_url, created_at")
    .maybeSingle();

  if (upsertError && isMissingAvatarColumnError(upsertError)) {
    const { data: legacyCreated } = await supabase
      .from("users")
      .upsert(
        {
          id: authUser.id,
          full_name: fullName,
          email,
          role,
          student_number: studentNumber,
        },
        { onConflict: "id" }
      )
      .select("id, full_name, email, role, student_number, created_at")
      .maybeSingle();

    const legacyProfile = legacyCreated
      ? ({
          ...(legacyCreated as PublicUser),
          avatar_url: metadataAvatarUrl,
        } satisfies PublicUser)
      : null;
    if (legacyProfile) {
      cacheUserProfile(legacyProfile);
    }
    return legacyProfile;
  }

  const createdProfile = created
    ? ({
        ...(created as PublicUser),
        avatar_url: (created as PublicUser).avatar_url ?? null,
      } satisfies PublicUser)
    : null;
  if (createdProfile) {
    cacheUserProfile(createdProfile);
  }
  return createdProfile;
}

export async function getServerSession(): Promise<{
  user: PublicUser;
  courseId?: string;
  supabase: SupabaseClient;
} | null> {
  try {
    const supabase = await createSupabaseServerClient();
    let authIdentity: AuthUserIdentity | null = null;

    // Verify JWT locally via cached JWKS (<1ms) when asymmetric signing keys are active
    const { data: claimsData, error: claimsError } =
      await supabase.auth.getClaims();

    if (!claimsError && claimsData?.claims?.sub) {
      authIdentity = {
        id: String(claimsData.claims.sub),
        email:
          typeof claimsData.claims.email === "string"
            ? claimsData.claims.email
            : null,
        user_metadata:
          (claimsData.claims.user_metadata as Record<string, unknown> | undefined) ??
          {},
      };
    } else {
      const {
        data: { user: authUser },
        error,
      } = await supabase.auth.getUser();
      if (!error && authUser) {
        authIdentity = {
          id: authUser.id,
          email: authUser.email,
          user_metadata: (authUser.user_metadata ?? {}) as Record<string, unknown>,
        };
      }
    }

    if (!authIdentity) return null;

    const profile = await ensureUserProfile(supabase, authIdentity);
    if (!profile) return null;

    const cookieStore = await cookies();
    const courseId = cookieStore.get(COURSE_COOKIE_NAME)?.value;

    return {
      user: profile,
      courseId: profile.role === "student" ? courseId : undefined,
      supabase,
    };
  } catch {
    return null;
  }
}

export async function requireRole(role: UserRole): Promise<{
  user: PublicUser;
  courseId?: string;
  supabase: SupabaseClient;
} | null> {
  const session = await getServerSession();
  if (!session || session.user.role !== role) {
    return null;
  }
  return session;
}
