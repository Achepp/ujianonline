import { NextResponse } from "next/server";
import { z } from "zod";
import {
  clearSelectedCourseCookie,
  ensureUserProfile,
  setSelectedCourseCookie,
} from "@/lib/auth";
import {
  createSupabaseServerClient,
  insertAuditLog,
  isUuid,
} from "@/lib/supabase/server";

const registerSchema = z.object({
  full_name: z.string().trim().min(2, "Nama lengkap minimal 2 karakter."),
  email: z.string().trim().email("Format email tidak valid."),
  password: z.string().min(6, "Kata sandi minimal 6 karakter."),
  role: z.enum(["student", "lecturer"]),
  student_number: z.string().trim().optional(),
  courseId: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Data pendaftaran tidak valid.",
        },
        { status: 400 }
      );
    }

    const { full_name, email, password, role, courseId } =
      parsed.data;

    if (role === "student") {
      return NextResponse.json(
        {
          error:
            "Pendaftaran mandiri mahasiswa dinonaktifkan. Akun mahasiswa dibuat otomatis oleh dosen melalui daftar peserta mata kuliah.",
        },
        { status: 403 }
      );
    }

    const supabase = await createSupabaseServerClient();
    const normalizedEmail = email.toLowerCase();

    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name,
          role,
          student_number: null,
        },
      },
    });

    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("already registered") || msg.includes("already exists")) {
        return NextResponse.json(
          { error: "Email sudah terdaftar. Silakan masuk dengan akun Anda." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: error.message || "Gagal mendaftarkan akun." },
        { status: 400 }
      );
    }

    if (!data.user) {
      return NextResponse.json(
        { error: "Gagal membuat akun pengguna." },
        { status: 500 }
      );
    }

    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return NextResponse.json(
        { error: "Email sudah terdaftar. Silakan masuk dengan akun Anda." },
        { status: 409 }
      );
    }

    if (!data.session) {
      return NextResponse.json(
        {
          requiresEmailConfirmation: true,
          message:
            "Pendaftaran berhasil. Silakan verifikasi email Anda terlebih dahulu sebelum masuk.",
        },
        { status: 201 }
      );
    }

    const profile = await ensureUserProfile(supabase, data.user);
    if (!profile) {
      return NextResponse.json(
        {
          error:
            "Akun Auth dibuat tetapi profil gagal disimpan. Pastikan schema.sql sudah dijalankan di Supabase.",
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

    let validCourseId: string | undefined;
    if (profile.role === "student" && courseId && isUuid(courseId)) {
      const { data: enrolled } = await supabase
        .from("course_members")
        .select("id")
        .eq("course_id", courseId)
        .eq("student_id", profile.id)
        .eq("enrollment_status", "active")
        .maybeSingle();
      if (enrolled) {
        validCourseId = courseId;
      }
    }

    if (validCourseId) {
      await setSelectedCourseCookie(validCourseId);
    } else {
      await clearSelectedCourseCookie();
    }

    await insertAuditLog(supabase, {
      user_id: profile.id,
      action: "user_registered",
      entity_type: "user",
      entity_id: profile.id,
      metadata: { role: profile.role },
    });

    return NextResponse.json(
      {
        requiresEmailConfirmation: false,
        user: profile,
        redirectTo: profile.role === "lecturer" ? "/lecturer" : "/student",
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Terjadi kesalahan saat memproses pendaftaran." },
      { status: 500 }
    );
  }
}
