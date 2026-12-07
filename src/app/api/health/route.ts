import { NextResponse } from "next/server";
import { getMonitoringSnapshot, logEvent } from "@/lib/logger";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = isSupabaseServerConfigured();
  let dbStatus: "ok" | "degraded" | "unconfigured" = configured
    ? "ok"
    : "unconfigured";
  let dbLatencyMs: number | null = null;
  let dbError: string | null = null;

  if (configured) {
    const start = performance.now();
    try {
      const supabase = await createSupabaseServerClient();
      const timeoutPromise = new Promise<{ error: { message: string } }>(
        (resolve) =>
          setTimeout(
            () => resolve({ error: { message: "Database health check timeout (4s)" } }),
            4000
          )
      );

      const queryPromise = supabase
        .from("courses")
        .select("id", { count: "exact", head: true });

      const result = await Promise.race([queryPromise, timeoutPromise]);
      dbLatencyMs = Math.round((performance.now() - start) * 100) / 100;

      if (result.error) {
        dbStatus = "degraded";
        dbError = result.error.message;
        if (result.error.message.includes("timeout")) {
          logEvent("error", "db_timeout", "Supabase health check timed out", {
            db_latency_ms: dbLatencyMs,
          });
        }
      }
    } catch (err) {
      dbLatencyMs = Math.round((performance.now() - start) * 100) / 100;
      dbStatus = "degraded";
      dbError = err instanceof Error ? err.message : "Database check failed";
      logEvent("error", "api_error", "Health check database exception", {
        error: dbError,
      });
    }
  }

  const mem = process.memoryUsage();
  const snapshot = getMonitoringSnapshot();
  const overallStatus = dbStatus === "ok" ? "ok" : "degraded";

  return NextResponse.json(
    {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      uptime_seconds: snapshot.uptime_seconds,
      node_version: process.version,
      database: {
        status: dbStatus,
        latency_ms: dbLatencyMs,
        ...(dbError ? { error: dbError } : {}),
      },
      memory_mb: {
        rss: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heap_used: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
        heap_total: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
      },
      metrics: {
        counters: snapshot.counters,
        routes: snapshot.routes,
      },
    },
    {
      status: overallStatus === "ok" ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
