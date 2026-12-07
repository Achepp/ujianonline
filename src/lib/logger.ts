export type LogLevel = "info" | "warn" | "error";

export type LogCategory =
  | "api_error"
  | "login_failure"
  | "autosave_failure"
  | "db_timeout"
  | "network_error"
  | "slow_request";

export interface LogRecord {
  timestamp: string;
  level: LogLevel;
  category: LogCategory;
  message: string;
  meta?: Record<string, unknown>;
}

const MAX_RECENT_EVENTS = 100;
const SLOW_REQUEST_THRESHOLD_MS = 1000;

interface MonitoringStore {
  startedAt: number;
  counters: {
    requests: number;
    errors: number;
    loginFailures: number;
    autosaveFailures: number;
    dbTimeouts: number;
    slowRequests: number;
  };
  recentEvents: LogRecord[];
  routeStats: Map<string, { count: number; totalMs: number; maxMs: number; errors: number }>;
}

const globalForLogger = globalThis as unknown as {
  __smartExamMonitor?: MonitoringStore;
};

function getStore(): MonitoringStore {
  if (!globalForLogger.__smartExamMonitor) {
    globalForLogger.__smartExamMonitor = {
      startedAt: Date.now(),
      counters: {
        requests: 0,
        errors: 0,
        loginFailures: 0,
        autosaveFailures: 0,
        dbTimeouts: 0,
        slowRequests: 0,
      },
      recentEvents: [],
      routeStats: new Map(),
    };
  }
  return globalForLogger.__smartExamMonitor;
}

export function logEvent(
  level: LogLevel,
  category: LogCategory,
  message: string,
  meta?: Record<string, unknown>
): void {
  const store = getStore();
  const record: LogRecord = {
    timestamp: new Date().toISOString(),
    level,
    category,
    message,
    ...(meta ? { meta } : {}),
  };

  if (category === "login_failure") store.counters.loginFailures += 1;
  if (category === "autosave_failure") store.counters.autosaveFailures += 1;
  if (category === "db_timeout") store.counters.dbTimeouts += 1;
  if (category === "slow_request") store.counters.slowRequests += 1;
  if (level === "error") store.counters.errors += 1;

  store.recentEvents.push(record);
  if (store.recentEvents.length > MAX_RECENT_EVENTS) {
    store.recentEvents.shift();
  }

  const line = JSON.stringify(record);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function recordApiMetric(
  route: string,
  durationMs: number,
  ok: boolean
): void {
  const store = getStore();
  store.counters.requests += 1;
  if (!ok) {
    store.counters.errors += 1;
  }

  const roundedMs = Math.round(durationMs * 100) / 100;
  const existing = store.routeStats.get(route) ?? {
    count: 0,
    totalMs: 0,
    maxMs: 0,
    errors: 0,
  };
  existing.count += 1;
  existing.totalMs += roundedMs;
  if (roundedMs > existing.maxMs) existing.maxMs = roundedMs;
  if (!ok) existing.errors += 1;

  // Keep map bounded
  if (!store.routeStats.has(route) && store.routeStats.size >= 50) {
    const firstKey = store.routeStats.keys().next().value;
    if (firstKey) store.routeStats.delete(firstKey);
  }
  store.routeStats.set(route, existing);

  if (roundedMs >= SLOW_REQUEST_THRESHOLD_MS) {
    logEvent("warn", "slow_request", `Slow API response on ${route}`, {
      route,
      duration_ms: roundedMs,
      ok,
    });
  }
}

export function getMonitoringSnapshot() {
  const store = getStore();
  const routes: Record<
    string,
    { count: number; avg_ms: number; max_ms: number; errors: number }
  > = {};

  for (const [route, stat] of store.routeStats.entries()) {
    routes[route] = {
      count: stat.count,
      avg_ms: stat.count > 0 ? Math.round((stat.totalMs / stat.count) * 100) / 100 : 0,
      max_ms: stat.maxMs,
      errors: stat.errors,
    };
  }

  return {
    uptime_seconds: Math.round((Date.now() - store.startedAt) / 1000),
    counters: { ...store.counters },
    routes,
    recent_events: store.recentEvents.slice(-20),
  };
}
