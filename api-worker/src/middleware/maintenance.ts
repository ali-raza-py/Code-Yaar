import type { Context, Next } from "hono";
import type { AppEnv } from "../types";
import { getSql } from "../database/client";

const EXEMPT_PREFIXES = [
  "/api/auth/",
  "/api/health/",
  "/api/platform/status/",
  "/api/admin/settings/",
  "/static/",
  "/media/",
  "/admin/login/",
];

export interface MaintenanceSnapshot {
  is_enabled: boolean;
  maintenance_message: string;
  estimated_return_time: string | null;
}

let maintenanceCache:
  | { expiresAt: number; value: MaintenanceSnapshot }
  | null = null;

const MAINTENANCE_CACHE_TTL_MS = 15_000;

export async function fetchMaintenanceSnapshot(
  env: AppEnv["Bindings"],
): Promise<MaintenanceSnapshot> {
  const now = Date.now();
  if (maintenanceCache && maintenanceCache.expiresAt > now) {
    return maintenanceCache.value;
  }

  try {
    const sql = getSql(env);
    const rows = await sql`
      SELECT is_enabled, maintenance_message, estimated_return_time
      FROM learning_maintenancesettings
      WHERE id = 1
      LIMIT 1
    `;
    const row = rows[0];
    const value = row
      ? {
          is_enabled: Boolean(row.is_enabled),
          maintenance_message: String(row.maintenance_message ?? ""),
          estimated_return_time: row.estimated_return_time
            ? new Date(row.estimated_return_time).toISOString()
            : null,
        }
      : {
          is_enabled: false,
          maintenance_message: "",
          estimated_return_time: null,
        };
    maintenanceCache = { expiresAt: now + MAINTENANCE_CACHE_TTL_MS, value };
    return value;
  } catch {
    // Fail open on transient DB errors during maintenance check so health/auth aren't masked.
    const value = {
      is_enabled: false,
      maintenance_message: "",
      estimated_return_time: null,
    };
    maintenanceCache = { expiresAt: now + MAINTENANCE_CACHE_TTL_MS, value };
    return value;
  }
}

/**
 * Mirrors Django's MaintenanceModeMiddleware:
 * blocks non-exempt API routes with 503 when maintenance mode is enabled,
 * while preserving access for superusers.
 */
export async function maintenanceGuard(c: Context<AppEnv>, next: Next) {
  if (c.req.method === "OPTIONS") {
    return next();
  }
  const path = c.req.path;
  if (EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return next();
  }
  if (c.get("isSuperuser")) {
    return next();
  }

  const snapshot = await fetchMaintenanceSnapshot(c.env);
  if (!snapshot.is_enabled) {
    return next();
  }

  const message =
    snapshot.maintenance_message ||
    "We are making improvements and will be back shortly.";
  c.header("Retry-After", "300");
  return c.json(
    {
      detail: message,
      code: "maintenance_mode",
      maintenance_mode: true,
      estimated_return_time: snapshot.estimated_return_time,
    },
    503,
  );
}
