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

export function applicationBaseUrl(env: Env): string {
  const value = (
    env.APP_BASE_URL ??
    env.SITE_URL ??
    env.FRONTEND_URL ??
    (isProduction(env) ? "https://codeyaar.tech" : "http://localhost:3000")
  ).replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("APP_BASE_URL must be an absolute application origin.");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("APP_BASE_URL must be an absolute origin without credentials or a path.");
  }
  if (isProduction(env) && parsed.protocol !== "https:") {
    throw new Error("APP_BASE_URL must use HTTPS in production.");
  }
  return parsed.origin;
}
