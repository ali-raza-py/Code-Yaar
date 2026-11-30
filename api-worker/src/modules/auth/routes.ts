import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { verifyPassword } from "./password";
import { signAccessToken } from "./jwt";
import { requireAuth } from "../../middleware/auth";

const auth = new Hono<AppEnv>();

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * POST /api/auth/login/
 * Accepts an email or username, mirroring the Django EmailOrUsernameModelBackend.
 * Returns a short-lived access token and sets the HttpOnly refresh cookie.
 */
auth.post("/login/", async (c) => {
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ detail: "Invalid credentials." }, 400);
  }
  const sql = getSql(c.env);
  const identifier = parsed.data.username;
  const rows = await sql`
    SELECT id, username, email, password, is_active, is_staff,
           email_verified, role
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.username = ${identifier} OR lower(u.email) = ${normalizeEmail(identifier)}
    LIMIT 1
  `;
  const user = rows[0];
  if (!user || !user.is_active) {
    return c.json({ detail: "No active account found with the given credentials." }, 401);
  }
  const ok = await verifyPassword(parsed.data.password, user.password);
  if (!ok) {
    return c.json({ detail: "No active account found with the given credentials." }, 401);
  }

  const access = await signAccessToken(c.env, {
    sub: String(user.id),
    role: user.role ?? (user.is_staff ? "admin" : "student"),
    email_verified: Boolean(user.email_verified),
  });

  return c.json({
    access: access,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role ?? (user.is_staff ? "admin" : "student"),
      email_verified: Boolean(user.email_verified),
    },
  });
});

/** GET /api/auth/me/ - current user summary. */
auth.get("/me/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,
           p.role, p.email_verified, p.xp_points, p.level
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.id = ${userId}
    LIMIT 1
  `;
  const user = rows[0];
  if (!user) return c.json({ detail: "Not found." }, 404);
  return c.json(user);
});

export default auth;
