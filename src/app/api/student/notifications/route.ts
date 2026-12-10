import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/supabase/server";

export async function GET() {
  const auth = await requireRole("student");
  if (!auth) {
    return NextResponse.json(
      { error: "Akses khusus mahasiswa." },
      { status: 403 }
    );
  }

  const { supabase, user } = auth;
  const { data: rawNotifications } = await supabase
    .from("student_notifications")
    .select("id, exam_id, student_id, sender_id, sender_name, message, created_at, read_at")
    .eq("student_id", user.id)
    .is("read_at", null)
    .order("created_at", { ascending: true })
    .limit(20);

  const list = rawNotifications ?? [];
  const examIds = Array.from(new Set(list.map((n) => n.exam_id)));
  const examMap = new Map<string, string>();

  if (examIds.length > 0) {
    const { data: examsData } = await supabase
      .from("exams")
      .select("id, title")
      .in("id", examIds);
    for (const e of examsData ?? []) {
      examMap.set(e.id, e.title);
    }
  }

  const notifications = list.map((n) => ({
    ...n,
    exam_title: examMap.get(n.exam_id) ?? "Ujian",
  }));

  return NextResponse.json({ notifications, student_name: user.full_name });
}

export async function PATCH(request: Request) {
  const auth = await requireRole("student");
  if (!auth) {
    return NextResponse.json(
      { error: "Akses khusus mahasiswa." },
      { status: 403 }
    );
  }

  let body: { id?: string; ids?: string[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Payload tidak valid." },
      { status: 400 }
    );
  }

  const targetIds = new Set<string>();
  if (isUuid(body.id)) targetIds.add(body.id);
  if (Array.isArray(body.ids)) {
    for (const id of body.ids) {
      if (isUuid(id)) targetIds.add(id);
    }
  }

  if (targetIds.size === 0) {
    return NextResponse.json(
      { error: "ID notifikasi wajib diisi." },
      { status: 400 }
    );
  }

  const readAt = new Date().toISOString();
  const { supabase, user } = auth;

  const { data: updatedRows } = await supabase
    .from("student_notifications")
    .update({ read_at: readAt })
    .eq("student_id", user.id)
    .is("read_at", null)
    .in("id", Array.from(targetIds))
    .select("id");

  return NextResponse.json({
    ok: true,
    updated: updatedRows?.length ?? 0,
    read_at: readAt,
  });
}
