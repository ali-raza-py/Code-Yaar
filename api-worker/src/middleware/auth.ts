import type { Context, Next } from "hono";
import type { AppEnv } from "../types";
import { verifyAccessToken } from "../modules/auth/jwt";

/**
 * Attach the authenticated user id to the request context when a valid
 * Bearer access token is present. Never rejects on its own: routes declare
 * whether authentication is required via `requireAuth` or `requireAdmin`.
 */
export async function attachUser(c: Context<AppEnv>, next: Next) {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (token) {
    const claims = await verifyAccessToken(c.env, token);
    if (claims) {
      c.set("userId", Number(claims.sub));
      c.set("role", claims.role);
      c.set("isSuperuser", Boolean(claims.is_superuser));
    }
  }
  await next();
}

export async function requireAuth(c: Context<AppEnv>, next: Next) {
  if (!c.get("userId")) {
    return c.json({ detail: "Authentication credentials were not provided." }, 401);
  }
  await next();
}

export async function requireAdmin(c: Context<AppEnv>, next: Next) {
  const role = c.get("role");
  if (!c.get("userId")) {
    return c.json({ detail: "Authentication credentials were not provided." }, 401);
  }
  if (role !== "admin" && role !== "administrator" && !c.get("isSuperuser")) {
    return c.json({ detail: "You do not have permission to perform this action." }, 403);
  }
  await next();
}
