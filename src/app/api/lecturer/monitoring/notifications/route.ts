import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { insertAuditLog, isUuid } from "@/lib/supabase/server";
import { publishStudentNotification } from "@/lib/notification-hub";
import { warmProctorTtsCache } from "@/lib/proctor-tts-server";

export async function POST(request: Request) {
  const auth = await requireRole("lecturer");
  if (!auth) {
    return NextResponse.json({ error: "Akses khusus dosen." }, { status: 403 });
  }

  let body: { exam_id?: string; student_id?: string; message?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Payload tidak valid." },
      { status: 400 }
    );
  }

  const examId = body.exam_id?.trim() ?? "";
  const studentId = body.student_id?.trim() ?? "";
  const message = body.message?.trim() ?? "";

  if (!examId || !studentId) {
    return NextResponse.json(
      { error: "Ujian dan mahasiswa tujuan wajib dipilih." },
      { status: 400 }
    );
  }

  if (!isUuid(examId) || !isUuid(studentId)) {
    return NextResponse.json(
      { error: "ID ujian atau mahasiswa tidak valid." },
      { status: 400 }
    );
  }

  if (!message) {
    return NextResponse.json(
      { error: "Pesan notifikasi tidak boleh kosong." },
      { status: 400 }
    );
  }

  if (message.length > 500) {
    return NextResponse.json(
      { error: "Pesan maksimal 500 karakter." },
      { status: 400 }
    );
  }

  const { supabase, user } = auth;

  const { data: exam } = await supabase
    .from("exams")
    .select("id, course_id, title")
    .eq("id", examId)
    .maybeSingle();

  if (!exam) {
    return NextResponse.json(
      { error: "Ujian tidak ditemukan." },
      { status: 404 }
    );
  }

  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", exam.course_id)
    .eq("lecturer_id", user.id)
    .maybeSingle();

  if (!course) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke ujian ini." },
      { status: 403 }
    );
  }

  const [{ data: isEnrolled }, { data: studentUser }] = await Promise.all([
    supabase
      .from("course_members")
      .select("id")
      .eq("course_id", exam.course_id)
      .eq("student_id", studentId)
      .eq("enrollment_status", "active")
      .maybeSingle(),
    supabase
      .from("users")
      .select("full_name")
      .eq("id", studentId)
      .maybeSingle(),
  ]);

  if (!isEnrolled) {
    return NextResponse.json(
      { error: "Mahasiswa tidak terdaftar pada mata kuliah ujian ini." },
      { status: 404 }
    );
  }

  const { data: notification, error } = await supabase
    .from("student_notifications")
    .insert({
      exam_id: exam.id,
      student_id: studentId,
      sender_id: user.id,
      sender_name: user.full_name,
      message,
    })
    .select("*")
    .single();

  if (error || !notification) {
    return NextResponse.json(
      { error: "Gagal mengirim notifikasi ke mahasiswa." },
      { status: 500 }
    );
  }

  await insertAuditLog(supabase, {
    user_id: user.id,
    action: "lecturer_notification_sent",
    entity_type: "notification",
    entity_id: notification.id,
    metadata: {
      exam_id: exam.id,
      student_id: studentId,
    },
  });

  const payload = {
    ...notification,
    exam_title: exam.title,
  };

  publishStudentNotification(payload);

  if (studentUser?.full_name) {
    warmProctorTtsCache({
      notificationId: notification.id,
      studentId,
      studentFullName: studentUser.full_name,
      message,
    });
  }

  return NextResponse.json({ notification: payload }, { status: 201 });
}
