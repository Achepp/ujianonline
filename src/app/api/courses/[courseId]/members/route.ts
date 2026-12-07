import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import {
  NIM_REGEX,
  nimToStudentEmail,
  normalizeNim,
} from "@/lib/student-identity";
import {
  createSupabaseAdminClient,
  insertAuditLog,
  isSupabaseAdminConfigured,
  isUuid,
} from "@/lib/supabase/server";

const singleMemberSchema = z.object({
  student_number: z
    .union([z.string(), z.number()])
    .transform((val) => normalizeNim(val))
    .pipe(
      z
        .string()
        .min(6, "NIM minimal 6 karakter.")
        .regex(
          NIM_REGEX,
          "NIM hanya boleh berisi huruf, angka, titik, strip, atau garis bawah."
        )
    ),
  full_name: z.string().trim().min(2, "Nama mahasiswa minimal 2 karakter."),
});

const bulkMemberSchema = z.object({
  students: z
    .array(
      z.object({
        student_number: z.union([z.string(), z.number()]),
        full_name: z.string(),
      })
    )
    .min(1, "Daftar mahasiswa dari file tidak boleh kosong."),
});

interface ProvisionedStudent {
  userId: string;
  fullName: string;
  email: string;
  studentNumber: string;
  created: boolean;
}

async function findAuthUserIdByEmail(
  adminClient: SupabaseClient,
  email: string
): Promise<string | null> {
  const target = email.toLowerCase();
  for (let page = 1; page <= 5; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error || !data?.users?.length) break;
    const matched = data.users.find(
      (u) => (u.email ?? "").toLowerCase() === target
    );
    if (matched) return matched.id;
    if (data.users.length < 1000) break;
  }
  return null;
}

async function provisionStudentAccount(
  adminClient: SupabaseClient,
  input: { nim: string; fullName: string }
): Promise<ProvisionedStudent> {
  const nim = normalizeNim(input.nim);
  const fullName = input.fullName.trim();
  const syntheticEmail = nimToStudentEmail(nim);

  const { data: existingRows } = await adminClient
    .from("users")
    .select("id, full_name, email, role, student_number")
    .or(`email.eq.${syntheticEmail},student_number.eq.${nim}`)
    .limit(2);

  const existingUser = existingRows?.[0];
  if (existingUser) {
    if (existingUser.role !== "student") {
      throw new Error(`NIM ${nim} sudah terdaftar sebagai akun dosen.`);
    }
    return {
      userId: existingUser.id,
      fullName: existingUser.full_name,
      email: existingUser.email,
      studentNumber: existingUser.student_number ?? nim,
      created: false,
    };
  }

  let userId: string | null = null;
  const { data: createdAuth, error: createErr } =
    await adminClient.auth.admin.createUser({
      email: syntheticEmail,
      password: nim,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role: "student",
        student_number: nim,
      },
    });

  if (createdAuth?.user) {
    userId = createdAuth.user.id;
  } else {
    const errMsg = createErr?.message?.toLowerCase() ?? "";
    if (
      errMsg.includes("already registered") ||
      errMsg.includes("already exists") ||
      errMsg.includes("already been registered")
    ) {
      userId = await findAuthUserIdByEmail(adminClient, syntheticEmail);
    }
    if (!userId) {
      throw new Error(
        createErr?.message || `Gagal membuat akun Auth untuk NIM ${nim}.`
      );
    }
  }

  const { error: profileErr } = await adminClient.from("users").upsert(
    {
      id: userId,
      full_name: fullName,
      email: syntheticEmail,
      role: "student",
      student_number: nim,
    },
    { onConflict: "id" }
  );

  if (profileErr) {
    throw new Error(`Gagal menyimpan profil untuk NIM ${nim}.`);
  }

  return {
    userId,
    fullName,
    email: syntheticEmail,
    studentNumber: nim,
    created: true,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const session = await requireRole("lecturer");
  if (!session) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan." },
      { status: 404 }
    );
  }

  const { supabase, user } = session;
  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("lecturer_id", user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan atau bukan milik Anda." },
      { status: 404 }
    );
  }

  const [{ data: memberRows }, { data: invitationRows }] = await Promise.all([
    supabase
      .from("course_members")
      .select("id, student_id, enrollment_status")
      .eq("course_id", courseId),
    supabase
      .from("course_invitations")
      .select("id, email, full_name, student_number")
      .eq("course_id", courseId)
      .order("created_at", { ascending: false }),
  ]);

  const studentIds = (memberRows ?? []).map((m) => m.student_id);
  const studentsMap = new Map<
    string,
    { full_name: string; email: string; student_number: string | null }
  >();

  if (studentIds.length > 0) {
    const { data: studentUsers } = await supabase
      .from("users")
      .select("id, full_name, email, student_number")
      .in("id", studentIds);

    for (const u of studentUsers ?? []) {
      studentsMap.set(u.id, {
        full_name: u.full_name,
        email: u.email,
        student_number: u.student_number,
      });
    }
  }

  const activeMembers = (memberRows ?? []).map((m) => {
    const student = studentsMap.get(m.student_id);
    return {
      id: m.id,
      student_id: m.student_id,
      full_name: student?.full_name ?? "Mahasiswa",
      email: student?.email ?? "",
      student_number: student?.student_number ?? "-",
      enrollment_status: m.enrollment_status,
    };
  });

  const pendingInvitations = (invitationRows ?? []).map((inv) => ({
    id: inv.id,
    student_id: "",
    full_name: inv.full_name,
    email: inv.email,
    student_number: inv.student_number || "-",
    enrollment_status: "pending",
  }));

  return NextResponse.json({
    admin_configured: isSupabaseAdminConfigured(),
    members: [...activeMembers, ...pendingInvitations],
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const session = await requireRole("lecturer");
  if (!session) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan." },
      { status: 404 }
    );
  }

  try {
    const { supabase, user } = session;
    const { data: course } = await supabase
      .from("courses")
      .select("id")
      .eq("id", courseId)
      .eq("lecturer_id", user.id)
      .maybeSingle();

    if (!course) {
      return NextResponse.json(
        { error: "Mata kuliah tidak ditemukan." },
        { status: 404 }
      );
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return NextResponse.json(
        {
          error:
            "SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di .env.local. Tambahkan Service Role Key dari Supabase Dashboard (Project Settings → API) lalu restart server agar akun mahasiswa dapat dibuat otomatis.",
        },
        { status: 503 }
      );
    }

    const body = await request.json();

    // Bulk import mode (from Excel / CSV: NIM + Nama Lengkap)
    if (body && Array.isArray(body.students)) {
      const parsedBulk = bulkMemberSchema.safeParse(body);
      if (!parsedBulk.success) {
        return NextResponse.json(
          {
            error:
              parsedBulk.error.issues[0]?.message ??
              "Format daftar mahasiswa tidak valid.",
          },
          { status: 400 }
        );
      }

      let skippedCount = 0;
      const validByNim = new Map<string, { nim: string; fullName: string }>();

      for (const raw of parsedBulk.data.students) {
        const check = singleMemberSchema.safeParse({
          student_number: raw.student_number,
          full_name: raw.full_name,
        });
        if (!check.success) {
          skippedCount += 1;
          continue;
        }
        const key = check.data.student_number.toLowerCase();
        validByNim.set(key, {
          nim: check.data.student_number,
          fullName: check.data.full_name,
        });
      }

      const uniqueStudents = Array.from(validByNim.values());
      if (uniqueStudents.length === 0) {
        return NextResponse.json(
          {
            error:
              "Tidak ada baris mahasiswa yang valid. Pastikan kolom NIM minimal 6 karakter dan Nama Lengkap minimal 2 karakter.",
          },
          { status: 400 }
        );
      }

      const nims = uniqueStudents.map((s) => s.nim);
      const syntheticEmails = uniqueStudents.map((s) =>
        nimToStudentEmail(s.nim)
      );

      const [
        { data: existingMembers },
        { data: usersByEmail },
        { data: usersByNim },
      ] = await Promise.all([
        supabase
          .from("course_members")
          .select("student_id")
          .eq("course_id", courseId),
        adminClient
          .from("users")
          .select("id, email, role, student_number")
          .in("email", syntheticEmails),
        adminClient
          .from("users")
          .select("id, email, role, student_number")
          .in("student_number", nims),
      ]);

      const enrolledStudentIds = new Set(
        (existingMembers ?? []).map((m) => m.student_id)
      );
      const existingByEmail = new Map<string, { id: string; role: string }>();
      const existingByNim = new Map<string, { id: string; role: string }>();

      for (const u of usersByEmail ?? []) {
        existingByEmail.set(u.email.toLowerCase(), { id: u.id, role: u.role });
      }
      for (const u of usersByNim ?? []) {
        if (u.student_number) {
          existingByNim.set(u.student_number.toLowerCase(), {
            id: u.id,
            role: u.role,
          });
        }
      }

      const resolvedStudentIds: string[] = [];
      const toCreate: Array<{ nim: string; fullName: string }> = [];
      let createdAccountsCount = 0;
      let failedCount = 0;
      const errors: string[] = [];

      for (const item of uniqueStudents) {
        const emailKey = nimToStudentEmail(item.nim);
        const matched =
          existingByEmail.get(emailKey) ??
          existingByNim.get(item.nim.toLowerCase());
        if (matched) {
          if (matched.role !== "student") {
            skippedCount += 1;
            continue;
          }
          resolvedStudentIds.push(matched.id);
        } else {
          toCreate.push(item);
        }
      }

      const BATCH_SIZE = 5;
      for (let i = 0; i < toCreate.length; i += BATCH_SIZE) {
        const batch = toCreate.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map((item) => provisionStudentAccount(adminClient, item))
        );

        for (const res of results) {
          if (res.status === "fulfilled") {
            resolvedStudentIds.push(res.value.userId);
            if (res.value.created) {
              createdAccountsCount += 1;
            }
          } else {
            failedCount += 1;
            if (errors.length < 5) {
              errors.push(
                res.reason instanceof Error
                  ? res.reason.message
                  : "Gagal membuat akun mahasiswa."
              );
            }
          }
        }
      }

      let addedCount = 0;
      let existingCount = 0;
      const uniqueIds = Array.from(new Set(resolvedStudentIds));

      if (uniqueIds.length > 0) {
        for (const studentId of uniqueIds) {
          if (enrolledStudentIds.has(studentId)) {
            existingCount += 1;
          } else {
            addedCount += 1;
          }
        }

        const memberUpserts = uniqueIds.map((studentId) => ({
          course_id: courseId,
          student_id: studentId,
          enrollment_status: "active" as const,
        }));

        const { error: mErr } = await supabase
          .from("course_members")
          .upsert(memberUpserts, { onConflict: "course_id,student_id" });

        if (mErr) {
          return NextResponse.json(
            { error: "Gagal menyimpan daftar anggota mahasiswa." },
            { status: 500 }
          );
        }
      }

      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "students_bulk_enrolled",
        entity_type: "course",
        entity_id: courseId,
        metadata: {
          added_count: addedCount,
          existing_count: existingCount,
          created_accounts_count: createdAccountsCount,
          skipped_count: skippedCount,
          failed_count: failedCount,
        },
      });

      return NextResponse.json({
        ok: true,
        added_count: addedCount,
        existing_count: existingCount,
        created_accounts_count: createdAccountsCount,
        skipped_count: skippedCount,
        failed_count: failedCount,
        errors,
      });
    }

    // Single student enroll mode
    const parsed = singleMemberSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Data mahasiswa tidak valid.",
        },
        { status: 400 }
      );
    }

    let provisioned: ProvisionedStudent;
    try {
      provisioned = await provisionStudentAccount(adminClient, {
        nim: parsed.data.student_number,
        fullName: parsed.data.full_name,
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Gagal membuat akun mahasiswa.",
        },
        { status: 400 }
      );
    }

    const { data: existingMembership } = await supabase
      .from("course_members")
      .select("id")
      .eq("course_id", courseId)
      .eq("student_id", provisioned.userId)
      .maybeSingle();

    const { data: upserted, error: upsertErr } = await supabase
      .from("course_members")
      .upsert(
        {
          course_id: courseId,
          student_id: provisioned.userId,
          enrollment_status: "active",
        },
        { onConflict: "course_id,student_id" }
      )
      .select("id, enrollment_status")
      .single();

    if (upsertErr || !upserted) {
      return NextResponse.json(
        { error: "Gagal mendaftarkan mahasiswa." },
        { status: 500 }
      );
    }

    if (!existingMembership) {
      await insertAuditLog(supabase, {
        user_id: user.id,
        action: "student_enrolled",
        entity_type: "course_member",
        entity_id: upserted.id,
        metadata: {
          course_id: courseId,
          student_number: provisioned.studentNumber,
          account_created: provisioned.created,
        },
      });
    }

    return NextResponse.json(
      {
        account_created: provisioned.created,
        member: {
          id: upserted.id,
          student_id: provisioned.userId,
          full_name: provisioned.fullName,
          email: provisioned.email,
          student_number: provisioned.studentNumber,
          enrollment_status: upserted.enrollment_status,
        },
      },
      { status: existingMembership ? 200 : 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Gagal menambahkan mahasiswa." },
      { status: 500 }
    );
  }
}
