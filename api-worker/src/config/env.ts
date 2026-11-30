import type { Env } from "../types";

/**
 * Resolve the PostgreSQL connection string. Prefer Hyperdrive (it pools and
 * caches connections close to the database); fall back to DATABASE_URL for
 * local dev or environments without Hyperdrive configured.
 */
export function databaseUrl(env: Env): string {
  if (env.DIRECT_DB === "true" && env.DATABASE_URL) return env.DATABASE_URL;
  const url = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!url) {
    throw new Error("No database configured: set the HYPERDRIVE binding or DATABASE_URL");
  }
  return url;
}

export function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? env.FRONTEND_URL ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

export function isProduction(env: Env): boolean {
  return env.ENVIRONMENT === "production";
}
