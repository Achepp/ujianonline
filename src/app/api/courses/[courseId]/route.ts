import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { invalidateCourseCatalogCache } from "@/lib/course-cache";
import { insertAuditLog, isUuid } from "@/lib/supabase/server";

export async function DELETE(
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
    .select("id, course_name, course_code")
    .eq("id", courseId)
    .eq("lecturer_id", user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan atau bukan milik Anda." },
      { status: 404 }
    );
  }

  const { error: deleteErr } = await supabase
    .from("courses")
    .delete()
    .eq("id", courseId)
    .eq("lecturer_id", user.id);

  if (deleteErr) {
    return NextResponse.json(
      { error: "Gagal menghapus mata kuliah." },
      { status: 500 }
    );
  }

  invalidateCourseCatalogCache();

  await insertAuditLog(supabase, {
    user_id: user.id,
    action: "course_deleted",
    entity_type: "course",
    entity_id: courseId,
    metadata: {
      course_code: course.course_code,
      course_name: course.course_name,
    },
  });

  return NextResponse.json({
    ok: true,
    deleted_course_id: courseId,
  });
}
