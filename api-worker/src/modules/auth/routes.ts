import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { verifyPassword, hashPassword } from "./password";
import { signAccessToken } from "./jwt";
import { requireAuth } from "../../middleware/auth";
import { mePayload, type UserRow } from "../users/shared";
import {
  sendEmail,
  verificationEmail,
  passwordResetEmail,
} from "./email";

const auth = new Hono<AppEnv>();

const TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

async function hashToken(token: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const credentialsSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

const registerSchema = z.object({
  full_name: z.string().trim().min(1),
  username: z.string().trim().min(1).max(150),
  email: z.string().email(),
  password: z.string().min(8),
  confirm_password: z.string().min(8),
});

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function sessionPayload(env: AppEnv["Bindings"]): Record<string, unknown> {
  const minutes = Number(env.ACCESS_TOKEN_TTL_MINUTES ?? "15");
  return {
    token_type: "Bearer",
    expires_in: minutes * 60,
  };
}

/** POST /api/auth/register/ — creates the account and issues a verification email. */
auth.post("/register/", async (c) => {
  const parsed = registerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ detail: "Invalid registration data." }, 400);
  }
  const data = parsed.data;
  if (data.password !== data.confirm_password) {
    return c.json({ detail: "Passwords do not match." }, 400);
  }
  const sql = getSql(c.env);
  const existing = await sql`
    SELECT id FROM auth_user
    WHERE username = ${data.username} OR lower(email) = ${normalizeEmail(data.email)}
    LIMIT 1
  `;
  if (existing[0]) {
    return c.json({ detail: "Account already exists." }, 409);
  }
  const parts = data.full_name.trim().split(/\s+/);
  const first = parts[0] ?? "";
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : "";
  const passwordHash = await hashPassword(data.password);
  const result = await sql`
    INSERT INTO auth_user (username, email, password, first_name, last_name, is_superuser, is_staff, is_active, last_login, date_joined)
    VALUES (${data.username}, ${data.email}, ${passwordHash}, ${first}, ${lastName}, false, false, true, null, now())
    RETURNING id, username, email, first_name, last_name, date_joined, is_staff
  `;
  const user = result[0];
  if (!user) return c.json({ detail: "Registration failed." }, 500);
  const userId = Number(user.id);
  await sql`
    INSERT INTO learning_userprofile (user_id, role, email_verified, xp_points, streak_days, level, avatar, bio, location, institution, education_level, github_url, linkedin_url, website_url, notification_preferences, created_at, updated_at, longest_streak, is_profile_public, show_activity, show_badges, show_courses)
    VALUES (${userId}, 'student', false, 0, 0, 1, '', '', '', '', '', '', '', '', '{}', now(), now(), 0, true, true, true, true)
    ON CONFLICT DO NOTHING
  `;

  const rawToken = randomToken();
  const tokenHash = await hashToken(rawToken);
  await sql`
    INSERT INTO learning_emailverificationtoken (user_id, token_hash, created_at, expires_at)
    VALUES (${userId}, ${tokenHash}, now(), now() + ${TOKEN_TTL_MS} * interval '1 millisecond')
  `;

  let emailSent = false;
  const siteUrl = (c.env.SITE_URL ?? "https://codeyaar.tech").replace(/\/+$/, "");
  const email = await sendEmail(c.env, verificationEmail(data.email, rawToken, siteUrl));
  if (email.ok) emailSent = true;

  return c.json({
    user: {
      id: userId,
      username: data.username,
      email: data.email,
      first_name: first,
      last_name: lastName,
      full_name: data.full_name,
      date_joined: String(user.date_joined),
      role: "student",
      email_verified: false,
      is_super_admin: false,
    },
    verification_email_sent: emailSent,
  }, 201);
});

/** POST /api/auth/login/ — email or username, mirroring Django's backend. */
auth.post("/login/", async (c) => {
  const parsed = credentialsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ detail: "Invalid credentials." }, 400);
  }
  const sql = getSql(c.env);
  const identifier = parsed.data.username;
  const rows = await sql`
    SELECT u.id AS id, u.username, u.email, u.password, u.is_active, u.is_staff,
           p.email_verified, p.role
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
    ...sessionPayload(c.env),
    access,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      full_name:
        ((String(user.first_name ?? "") + " " + String(user.last_name ?? "")).trim() ||
          String(user.username ?? "")),
      date_joined: String(user.date_joined ?? ""),
      role: user.role ?? (user.is_staff ? "admin" : "student"),
      email_verified: Boolean(user.email_verified),
      is_super_admin: Boolean(user.is_staff),
    },
  });
});

/** POST /api/auth/logout/ — clears the session client-side (cookie is HttpOnly). */
auth.post("/logout/", async (c) => {
  return c.json({ detail: "Logged out." });
});

/** POST /api/auth/token/refresh/ — exchange nothing; client re-derives from cookie. */
auth.post("/token/refresh/", async (c) => {
  return c.json({ detail: "Use the refresh cookie endpoint on the Django backend." }, 501);
});

/** POST /api/auth/verify-email/ — confirms an email verification token. */
auth.post("/verify-email/", async (c) => {
  const sql = getSql(c.env);
  const body = await c.req.json().catch(() => ({}));
  const token = typeof body.token === "string" ? body.token : "";
  if (!token) {
    return c.json({ detail: "Token is required." }, 400);
  }
  const tokenHash = await hashToken(token);
  const rows = await sql`
    SELECT ev.user_id, ev.used_at, ev.expires_at
    FROM learning_emailverificationtoken ev
    WHERE ev.token_hash = ${tokenHash}
    ORDER BY ev.created_at DESC
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    return c.json({ detail: "Invalid or expired verification token." }, 400);
  }
  if (row.used_at) {
    return c.json({ detail: "Verification token already used." }, 400);
  }
  if (new Date(row.expires_at) < new Date()) {
    return c.json({ detail: "Verification token expired." }, 400);
  }
  const userId = Number(row.user_id);
  await sql`
    UPDATE learning_emailverificationtoken SET used_at = now() WHERE user_id = ${userId} AND token_hash = ${tokenHash}
  `;
  await sql`
    UPDATE learning_userprofile SET email_verified = true, email_verified_at = now() WHERE user_id = ${userId}
  `;
  await sql`
    UPDATE auth_user SET email_verified = true WHERE id = ${userId}
  `;

  const meRows = await sql`
    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,
           u.date_joined,
           p.role, p.email_verified, p.xp_points, p.level,
           p.email_verified_at, p.last_active_at, p.created_at,
           p.avatar, p.bio, p.institution, p.education_level,
           p.github_url, p.linkedin_url,
           p.notification_preferences, p.location, p.website_url,
           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,
           p.longest_streak
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.id = ${userId}
    LIMIT 1
  `;
  const userRow = meRows[0];
  if (!userRow) return c.json({ detail: "Not found." }, 404);
  return c.json({ detail: "Email verified.", user: mePayload(userRow as UserRow, userRow as UserRow) });
});

/** POST /api/auth/password-reset/ — requests a password reset email. */
auth.post("/password-reset/", async (c) => {
  const sql = getSql(c.env);
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!email) {
    return c.json({ detail: "Email is required." }, 400);
  }
  const rows = await sql`
    SELECT u.id FROM auth_user u WHERE lower(u.email) = ${normalizeEmail(email)} LIMIT 1
  `;
  // Always return success to avoid enumerating accounts.
  const user = rows[0];
  if (user) {
    const userId = Number(user.id);
    const rawToken = randomToken();
    const tokenHash = await hashToken(rawToken);
    await sql`
      INSERT INTO learning_passwordresettoken (user_id, token_hash, created_at, expires_at)
      VALUES (${userId}, ${tokenHash}, now(), now() + ${TOKEN_TTL_MS} * interval '1 millisecond')
    `;
    const siteUrl = (c.env.SITE_URL ?? "https://codeyaar.tech").replace(/\/+$/, "");
    const emailResult = await sendEmail(c.env, passwordResetEmail(email, rawToken, siteUrl));
    // Intentionally not surfacing whether the send succeeded.
    void emailResult;
  }
  return c.json({ detail: "If an account exists for that email, a reset link was sent." });
});

/** POST /api/auth/password-reset/confirm/ — confirms a password reset. */
auth.post("/password-reset/confirm/", async (c) => {
  const sql = getSql(c.env);
  const body = await c.req.json().catch(() => ({}));
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";
  const confirm = typeof body.confirm_password === "string" ? body.confirm_password : "";
  if (!token || !password || password !== confirm) {
    return c.json({ detail: "Invalid reset data." }, 400);
  }
  if (password.length < 8) {
    return c.json({ detail: "Password must be at least 8 characters." }, 400);
  }
  const tokenHash = await hashToken(token);
  const rows = await sql`
    SELECT pr.user_id, pr.used_at, pr.expires_at
    FROM learning_passwordresettoken pr
    WHERE pr.token_hash = ${tokenHash}
    ORDER BY pr.created_at DESC
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    return c.json({ detail: "Invalid or expired reset token." }, 400);
  }
  if (row.used_at) {
    return c.json({ detail: "Reset token already used." }, 400);
  }
  if (new Date(row.expires_at) < new Date()) {
    return c.json({ detail: "Reset token expired." }, 400);
  }
  const userId = Number(row.user_id);
  const { hashPassword } = await import("./password");
  const newHash = await hashPassword(password);
  await sql`UPDATE auth_user SET password = ${newHash} WHERE id = ${userId}`;
  await sql`UPDATE learning_passwordresettoken SET used_at = now() WHERE user_id = ${userId} AND token_hash = ${tokenHash}`;
  return c.json({ detail: "Password reset. You can sign in now." });
});

/** GET /api/auth/me/ — current user, nested user/profile shape. */
auth.get("/me/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,
           u.date_joined,
           p.role, p.email_verified, p.xp_points, p.level,
           p.email_verified_at, p.last_active_at, p.created_at,
           p.avatar, p.bio, p.institution, p.education_level,
           p.github_url, p.linkedin_url,
           p.notification_preferences, p.location, p.website_url,
           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,
           p.longest_streak
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.id = ${userId}
    LIMIT 1
  `;
  const userRow = rows[0];
  if (!userRow) return c.json({ detail: "Not found." }, 404);
  return c.json(mePayload(userRow as UserRow, userRow as UserRow));
});

/** PATCH /api/auth/me/ — update profile fields the frontend allows. */
auth.patch("/me/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const data = await c.req.json().catch(() => ({}));
  const allowed: Record<string, unknown> = {};
  for (const key of [
    "first_name", "last_name", "bio", "location", "institution",
    "github_url", "linkedin_url", "website_url", "education_level",
    "is_profile_public", "show_badges", "show_activity", "show_courses",
  ]) {
    if (key in data) allowed[key] = data[key];
  }
  const profileCols = Object.keys(allowed);
  if (profileCols.length) {
    const sets = profileCols.map((k, i) => `${k} = $${i + 2}`).join(", ");
    await (sql.unsafe as any)(
      `UPDATE learning_userprofile SET ${sets}, updated_at = now() WHERE user_id = $1`,
      [userId, ...profileCols.map((k) => allowed[k])],
    );
  }
  if (data.first_name || data.last_name || data.email || data.username) {
    const userSets: string[] = [];
    const userVals: unknown[] = [];
    let idx = 1;
    if (data.first_name) { userSets.push(`first_name = $${++idx}`); userVals.push(data.first_name); }
    if (data.last_name) { userSets.push(`last_name = $${++idx}`); userVals.push(data.last_name); }
    if (userSets.length) {
      await (sql.unsafe as any)(
        `UPDATE auth_user SET ${userSets.join(", ")} WHERE id = $${++idx}`,
        [...userVals, userId],
      );
    }
  }
  const rows = await sql`
    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,
           u.date_joined,
           p.role, p.email_verified, p.xp_points, p.level,
           p.email_verified_at, p.last_active_at, p.created_at,
           p.avatar, p.bio, p.institution, p.education_level,
           p.github_url, p.linkedin_url,
           p.notification_preferences, p.location, p.website_url,
           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,
           p.longest_streak
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.id = ${userId}
    LIMIT 1
  `;
  return c.json(mePayload(rows[0] as UserRow, rows[0] as UserRow));
});

export default auth;
