import type { SupabaseClient, User as SupabaseAuthUser } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PublicUser, UserRole } from "@/types/database";

const COURSE_COOKIE_NAME = "smart_exam_course_id";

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

export async function ensureUserProfile(
  supabase: SupabaseClient,
  authUser: SupabaseAuthUser
): Promise<PublicUser | null> {
  const { data: existing, error: fetchError } = await supabase
    .from("users")
    .select("id, full_name, email, role, student_number, created_at")
    .eq("id", authUser.id)
    .maybeSingle();

  if (existing) {
    return existing as PublicUser;
  }

  if (fetchError && fetchError.code === "42P01") {
    return null;
  }

  const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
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

  const { data: created } = await supabase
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

  return (created as PublicUser | null) ?? null;
}

export async function getServerSession(): Promise<{
  user: PublicUser;
  courseId?: string;
  supabase: SupabaseClient;
} | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user: authUser },
      error,
    } = await supabase.auth.getUser();

    if (error || !authUser) return null;

    const profile = await ensureUserProfile(supabase, authUser);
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
