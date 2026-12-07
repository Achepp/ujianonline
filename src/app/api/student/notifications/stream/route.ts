import { requireRole } from "@/lib/auth";
import { subscribeStudentNotifications } from "@/lib/notification-hub";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireRole("student");
  if (!auth) {
    return new Response("Forbidden", { status: 403 });
  }

  const encoder = new TextEncoder();
  const studentId = auth.user.id;
  const supabase = auth.supabase;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const sendEvent = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      // Send currently unread notifications asynchronously upon connect
      void (async () => {
        try {
          const { data: rawUnread } = await supabase
            .from("student_notifications")
            .select("*")
            .eq("student_id", studentId)
            .is("read_at", null)
            .order("created_at", { ascending: true });

          if (closed) return;

          const list = rawUnread ?? [];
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

          if (closed) return;

          const unread = list.map((n) => ({
            ...n,
            exam_title: examMap.get(n.exam_id) ?? "Ujian",
          }));

          sendEvent("init", { notifications: unread });
        } catch {
          if (!closed) {
            sendEvent("init", { notifications: [] });
          }
        }
      })();

      // Subscribe to real-time lecturer notifications
      const unsubscribe = subscribeStudentNotifications(
        studentId,
        (notification) => {
          sendEvent("notification", notification);
        }
      );

      // Keep-alive heartbeat every 20 seconds
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          closed = true;
        }
      }, 20_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      request.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
