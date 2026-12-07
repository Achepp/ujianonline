import type { StudentNotification } from "@/types/database";

export interface NotificationPayload extends StudentNotification {
  exam_title?: string;
}

type Listener = (notification: NotificationPayload) => void;

interface NotificationHub {
  listeners: Map<string, Set<Listener>>;
}

const globalForHub = globalThis as unknown as {
  __smartExamNotificationHub?: NotificationHub;
};

function getHub(): NotificationHub {
  if (!globalForHub.__smartExamNotificationHub) {
    globalForHub.__smartExamNotificationHub = {
      listeners: new Map<string, Set<Listener>>(),
    };
  }
  return globalForHub.__smartExamNotificationHub;
}

export function subscribeStudentNotifications(
  studentId: string,
  listener: Listener
): () => void {
  const hub = getHub();
  let set = hub.listeners.get(studentId);
  if (!set) {
    set = new Set<Listener>();
    hub.listeners.set(studentId, set);
  }
  set.add(listener);

  return () => {
    const current = hub.listeners.get(studentId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      hub.listeners.delete(studentId);
    }
  };
}

export function publishStudentNotification(
  notification: NotificationPayload
): void {
  const hub = getHub();
  const set = hub.listeners.get(notification.student_id);
  if (!set) return;
  for (const listener of set) {
    try {
      listener(notification);
    } catch {
      // Ignore closed stream listener errors
    }
  }
}
