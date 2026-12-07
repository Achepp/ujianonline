import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { recordApiMetric } from "@/lib/logger";
import {
  createSupabaseServerClient,
  insertAuditLog,
  isMissingSchemaError,
} from "@/lib/supabase/server";

const COURSE_CATALOG_CACHE_TTL_MS = 10_000;
let cachedCatalog: { courses: Array<Record<string, unknown>>; expiresAt: number } | null = null;

const createCourseSchema = z.object({
  course_name: z.string().min(3, "Nama mata kuliah minimal 3 karakter."),
  course_code: z.string().min(2, "Kode mata kuliah minimal 2 karakter."),
  description: z.string().optional().default(""),
});

export async function GET() {
  const startedAt = performance.now();
  try {
    if (cachedCatalog && cachedCatalog.expiresAt > Date.now()) {
      recordApiMetric("/api/courses", performance.now() - startedAt, true);
      return NextResponse.json(
        { courses: cachedCatalog.courses },
        {
          headers: {
            "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30",
          },
        }
      );
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_public_course_catalog");

    if (error) {
      recordApiMetric("/api/courses", performance.now() - startedAt, false);
      if (isMissingSchemaError(error)) {
        return NextResponse.json(
          {
            error:
              "Skema database Supabase belum dijalankan. Jalankan file supabase/schema.sql di SQL Editor Supabase.",
          },
          { status: 500 }
        );
      }
      return NextResponse.json(
        { error: "Gagal memuat daftar mata kuliah dari Supabase." },
        { status: 500 }
      );
    }

    const courses = (data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row.id),
      course_name: String(row.course_name ?? ""),
      course_code: String(row.course_code ?? ""),
      description: String(row.description ?? ""),
      lecturer_id: String(row.lecturer_id ?? ""),
      lecturer_name: String(row.lecturer_name ?? "Dosen Pengampu"),
      exam_status: row.exam_status as
        | "Ujian berlangsung"
        | "Ujian tersedia"
        | "Belum tersedia",
      next_exam: (row.next_exam as Record<string, unknown> | null) ?? null,
      enrolled_count: Number(row.enrolled_count ?? 0),
      exam_count: Number(row.exam_count ?? 0),
      created_at: String(row.created_at ?? ""),
    }));

    cachedCatalog = {
      courses,
      expiresAt: Date.now() + COURSE_CATALOG_CACHE_TTL_MS,
    };

    recordApiMetric("/api/courses", performance.now() - startedAt, true);
    return NextResponse.json(
      { courses },
      {
        headers: {
          "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30",
        },
      }
    );
  } catch {
    recordApiMetric("/api/courses", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Gagal terhubung ke Supabase." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const session = await requireRole("lecturer");
  if (!session) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const parsed = createCourseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Data mata kuliah tidak valid.",
        },
        { status: 400 }
      );
    }

    const { supabase, user } = session;
    const { data: created, error } = await supabase
      .from("courses")
      .insert({
        course_name: parsed.data.course_name.trim(),
        course_code: parsed.data.course_code.trim().toUpperCase(),
        lecturer_id: user.id,
        description: parsed.data.description.trim(),
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: "Kode mata kuliah sudah digunakan." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Gagal membuat mata kuliah." },
        { status: 500 }
      );
    }

    cachedCatalog = null;
    await insertAuditLog(supabase, {
      user_id: user.id,
      action: "course_created",
      entity_type: "course",
      entity_id: created.id,
      metadata: {
        course_code: created.course_code,
        course_name: created.course_name,
      },
    });

    return NextResponse.json({ course: created }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Gagal membuat mata kuliah." },
      { status: 500 }
    );
  }
}
