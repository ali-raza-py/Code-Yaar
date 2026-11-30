import type { Context, Next } from "hono";
import type { AppEnv } from "../types";
import { allowedOrigins } from "../config/env";

/**
 * CORS mirroring django-cors-headers: only configured origins are echoed,
 * credentials are allowed, and preflight is answered with 204.
 */
export async function cors(c: Context<AppEnv>, next: Next) {
  const origin = c.req.header("Origin") ?? "";
  const allowed = allowedOrigins(c.env);
  const isAllowed = origin && allowed.includes(origin);

  if (c.req.method === "OPTIONS") {
    const headers: Record<string, string> = {
      "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Authorization,Content-Type,X-CSRFToken",
      "Access-Control-Max-Age": "86400",
    };
    if (isAllowed) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Credentials"] = "true";
      headers["Vary"] = "Origin";
    }
    return c.body(null, 204, headers);
  }

  await next();
  if (isAllowed) {
    c.res.headers.set("Access-Control-Allow-Origin", origin);
    c.res.headers.set("Access-Control-Allow-Credentials", "true");
    c.res.headers.append("Vary", "Origin");
  }
  return;
}
