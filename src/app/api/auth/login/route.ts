import { NextResponse } from "next/server";
import { z } from "zod";
import {
  clearSelectedCourseCookie,
  ensureUserProfile,
  setSelectedCourseCookie,
} from "@/lib/auth";
import {
  isValidNim,
  nimToStudentEmail,
  normalizeNim,
} from "@/lib/student-identity";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
  insertAuditLog,
  isUuid,
} from "@/lib/supabase/server";

const loginSchema = z
  .object({
    identifier: z.string().trim().optional(),
    username: z.string().trim().optional(),
    email: z.string().trim().optional(),
    password: z.string().min(4, "Kata sandi minimal 4 karakter."),
    courseId: z.string().optional(),
    expectedRole: z.enum(["student", "lecturer"]).optional(),
  })
  .refine(
    (val) => {
      const raw = (val.identifier ?? val.username ?? val.email ?? "").trim();
      return raw.length >= 4;
    },
    { message: "Username (NIM) atau email minimal 4 karakter." }
  );

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Data login tidak valid." },
        { status: 400 }
      );
    }

    const { identifier, username, email, password, courseId, expectedRole } =
      parsed.data;
    const rawIdentifier = (identifier ?? username ?? email ?? "").trim();

    if (expectedRole === "lecturer") {
      const emailCheck = z
        .string()
        .email("Format email dosen tidak valid.")
        .safeParse(rawIdentifier);
      if (!emailCheck.success) {
        return NextResponse.json(
          { error: emailCheck.error.issues[0]?.message ?? "Format email dosen tidak valid." },
          { status: 400 }
        );
      }
    }

    const isEmailLogin = rawIdentifier.includes("@");
    const supabase = await createSupabaseServerClient();

    let signInEmail = rawIdentifier.toLowerCase();
    let cleanNim = "";

    if (!isEmailLogin) {
      cleanNim = normalizeNim(rawIdentifier);
      if (!isValidNim(cleanNim)) {
        return NextResponse.json(
          {
            error:
              "Format NIM tidak valid. Gunakan minimal 6 karakter huruf/angka tanpa spasi.",
          },
          { status: 400 }
        );
      }
      signInEmail = nimToStudentEmail(cleanNim);
    }

    let { data, error } = await supabase.auth.signInWithPassword({
      email: signInEmail,
      password,
    });

    if ((error || !data.user) && !isEmailLogin && cleanNim) {
      const adminClient = createSupabaseAdminClient();
      if (adminClient) {
        const { data: legacyStudent } = await adminClient
          .from("users")
          .select("email")
          .eq("role", "student")
          .eq("student_number", cleanNim)
          .maybeSingle();

        if (
          legacyStudent?.email &&
          legacyStudent.email.toLowerCase() !== signInEmail
        ) {
          const retry = await supabase.auth.signInWithPassword({
            email: legacyStudent.email.toLowerCase(),
            password,
          });
          data = retry.data;
          error = retry.error;
        }
      }
    }

    if (error || !data.user) {
      const msg = error?.message?.toLowerCase() ?? "";
      const errorText = msg.includes("email not confirmed")
        ? "Email belum diverifikasi. Silakan periksa kotak masuk email Anda."
        : !isEmailLogin || expectedRole === "student"
          ? "NIM atau kata sandi salah. Periksa kembali akun Anda."
          : "Email atau kata sandi salah. Periksa kembali akun Anda.";
      return NextResponse.json({ error: errorText }, { status: 401 });
    }

    const profile = await ensureUserProfile(supabase, data.user);
    if (!profile) {
      await supabase.auth.signOut();
      return NextResponse.json(
        {
          error:
            "Profil pengguna tidak ditemukan. Pastikan schema.sql telah dijalankan di Supabase.",
        },
        { status: 500 }
      );
    }

    if (profile.role === "student") {
      try {
        await supabase.rpc("claim_pending_invitations");
      } catch {
        // Ignore if RPC not yet deployed
      }
    }

    if (expectedRole && profile.role !== expectedRole) {
      await supabase.auth.signOut();
      await clearSelectedCourseCookie();
      return NextResponse.json(
        {
          error:
            expectedRole === "lecturer"
              ? "Akun ini bukan akun dosen. Silakan masuk melalui portal mahasiswa."
              : "Akun ini adalah akun dosen. Silakan masuk melalui portal dosen.",
        },
        { status: 403 }
      );
    }

    if (profile.role === "student" && courseId) {
      if (!isUuid(courseId)) {
        await supabase.auth.signOut();
        await clearSelectedCourseCookie();
        return NextResponse.json(
          { error: "Mata kuliah yang dipilih tidak valid." },
          { status: 400 }
        );
      }

      const { data: enrolled } = await supabase
        .from("course_members")
        .select("id")
        .eq("course_id", courseId)
        .eq("student_id", profile.id)
        .eq("enrollment_status", "active")
        .maybeSingle();

      if (!enrolled) {
        await supabase.auth.signOut();
        await clearSelectedCourseCookie();
        return NextResponse.json(
          {
            error:
              "Akun mahasiswa Anda tidak terdaftar pada mata kuliah yang dipilih.",
          },
          { status: 403 }
        );
      }
    }

    await setSelectedCourseCookie(
      profile.role === "student" ? courseId : undefined
    );

    await insertAuditLog(supabase, {
      user_id: profile.id,
      action: "user_login",
      entity_type: "user",
      entity_id: profile.id,
      metadata: { role: profile.role, courseId: courseId ?? null },
    });

    return NextResponse.json(
      {
        user: profile,
        redirectTo: profile.role === "lecturer" ? "/lecturer" : "/student",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message =
      err instanceof Error && err.message.includes("Konfigurasi Supabase")
        ? err.message
        : "Terjadi kesalahan saat memproses login.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
