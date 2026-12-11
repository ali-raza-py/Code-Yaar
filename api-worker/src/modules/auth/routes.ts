import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import type { AppEnv } from "../../types";
import { getSql, type Sql } from "../../database/client";
import { applicationBaseUrl, isProduction } from "../../config/env";
import { verifyPassword, hashPassword, needsPasswordReset } from "./password";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "./jwt";
import { requireAuth } from "../../middleware/auth";
import { mePayload, type UserRow } from "../users/shared";
import { sendEmail, verificationEmail, passwordResetEmail } from "./email";
const auth = new Hono<AppEnv>();
const TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
async function hashToken(token: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
const credentialsSchema = z
  .object({
    // The SPA posts `identifier` (email or username); the Django API and older
    // clients used `username`. Accept both so sign-in never fails on the name.
    identifier: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).optional(),
    password: z.string().min(1),
  })
  .transform((data) => ({
    identifier: data.identifier ?? data.username ?? "",
    password: data.password,
  }))
  .refine((data) => data.identifier.length > 0, {
    message: "Email or username is required.",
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
function refreshCookieName(env: AppEnv["Bindings"]): string {
  return env.AUTH_REFRESH_COOKIE_NAME ?? "cy_refresh";
}
function setRefreshCookie(c: Context<AppEnv>, rawToken: string): void {
  const days = Number(c.env.REFRESH_TOKEN_TTL_DAYS ?? "14");
  const prod = isProduction(c.env);
  setCookie(c, refreshCookieName(c.env), rawToken, {
    path: "/",
    httpOnly: true,
    secure: prod,
    sameSite: prod ? "None" : "Lax",
    maxAge: days * 24 * 60 * 60,
  });
}
function clearRefreshCookie(c: Context<AppEnv>): void {
  const prod = isProduction(c.env);
  deleteCookie(c, refreshCookieName(c.env), {
    path: "/",
    httpOnly: true,
    secure: prod,
    sameSite: prod ? "None" : "Lax",
  });
}
function constantTimeStrEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
function requireDoubleSubmitCsrf(c: Context<AppEnv>): boolean {
  const cookie = getCookie(c, "csrftoken") ?? "";
  const header = c.req.header("X-CSRFToken") ?? "";
  if (!cookie || !header) return false;
  return constantTimeStrEqual(cookie, header);
}
async function recordOutstandingToken(
  sql: Sql,
  userId: number,
  jti: string,
  token: string,
  expiresAt: Date,
): Promise<void> {
  await sql`    INSERT INTO token_blacklist_outstandingtoken (user_id, jti, token, created_at, expires_at)    VALUES (${userId}, ${jti}, ${token}, now(), ${expiresAt.toISOString()})    ON CONFLICT (jti) DO NOTHING  `.catch(
    () => undefined,
  );
}
async function isTokenBlacklisted(sql: Sql, jti: string): Promise<boolean> {
  const rows =
    await sql`    SELECT 1    FROM token_blacklist_blacklistedtoken bt    JOIN token_blacklist_outstandingtoken ot ON ot.id = bt.token_id    WHERE ot.jti = ${jti}    LIMIT 1  `.catch(
      () => [],
    );
  return rows.length > 0;
}
async function blacklistTokenByJti(sql: Sql, jti: string): Promise<void> {
  await sql`    INSERT INTO token_blacklist_blacklistedtoken (token_id, blacklisted_at)    SELECT id, now()    FROM token_blacklist_outstandingtoken    WHERE jti = ${jti}    ON CONFLICT DO NOTHING  `.catch(
    () => undefined,
  );
}
function sessionPayload(env: AppEnv["Bindings"]): Record<string, unknown> {
  const minutes = Number(env.ACCESS_TOKEN_TTL_MINUTES ?? "15");
  return { token_type: "Bearer", expires_in: minutes * 60 };
}
/** GET /api/auth/csrf/ — bootstraps the double-submit CSRF cookie for SPA clients. */
auth.get(
  "/csrf/",
  (c) => {
    const existing = getCookie(c, "csrftoken");
    const csrfToken = existing && existing.length >= 16 ? existing : randomToken().slice(0, 32);
    const prod = isProduction(c.env);
    setCookie(c, "csrftoken", csrfToken, {
      path: "/",
      httpOnly: false,
      secure: prod,
      sameSite: prod ? "None" : "Lax",
      maxAge: 60 * 60 * 24 * 7,
    });
    return c.json({ csrfToken });
  },
);
/** POST /api/auth/register/ — creates the account and issues a verification email. */
auth.post(
  "/register/",
  async (c) => {
    const parsed = registerSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ detail: "Invalid registration data." }, 400);
    }
    const data = parsed.data;
    if (data.password !== data.confirm_password) {
      return c.json({ detail: "Passwords do not match." }, 400);
    }
    try {
      const sql = getSql(c.env);
      const existing =
        await sql`      SELECT id FROM auth_user      WHERE username = ${data.username} OR lower(email) = ${normalizeEmail(data.email)}      LIMIT 1    `;
      if (existing[0]) {
        return c.json({ detail: "Account already exists." }, 409);
      }
      const parts = data.full_name.trim().split(/\s+/);
      const first = parts[0] ?? "";
      const lastName = parts.length > 1 ? parts.slice(1).join(" ") : "";
      const passwordHash = await hashPassword(data.password);
      const result =
        await sql`      INSERT INTO auth_user (username, email, password, first_name, last_name, is_superuser, is_staff, is_active, last_login, date_joined)      VALUES (${data.username}, ${data.email}, ${passwordHash}, ${first}, ${lastName}, false, false, true, null, now())      RETURNING id, username, email, first_name, last_name, date_joined, is_staff    `;
      const user = result[0];
      if (!user) return c.json({ detail: "Registration failed." }, 500);
      const userId = Number(user.id);
      await sql`      INSERT INTO learning_userprofile (user_id, role, email_verified, xp_points, streak_days, level, avatar, bio, location, institution, education_level, github_url, linkedin_url, website_url, notification_preferences, created_at, updated_at, longest_streak, is_profile_public, show_activity, show_badges, show_courses)      VALUES (${userId}, 'student', false, 0, 0, 1, '', '', '', '', '', '', '', '', '{}', now(), now(), 0, true, true, true, true)      ON CONFLICT DO NOTHING    `;
      const rawToken = randomToken();
      const tokenHash = await hashToken(rawToken);
      await sql`      INSERT INTO learning_emailverificationtoken (user_id, token_hash, created_at, expires_at)      VALUES (${userId}, ${tokenHash}, now(), now() + ${TOKEN_TTL_MS} * interval '1 millisecond')    `;
      let emailSent = false;
      const siteUrl = applicationBaseUrl(c.env);
      const email = await sendEmail(c.env, verificationEmail(data.email, rawToken, siteUrl));
      if (email.ok) emailSent = true;
      return c.json(
        {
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
        },
        201,
      );
    } catch (error) {
      return c.json(
        { detail: "Registration error: " + String((error as Error)?.message ?? error) },
        500,
      );
    }
  },
);
/** POST /api/auth/login/ — email or username, mirroring Django's backend. */
auth.post(
  "/login/",
  async (c) => {
    const parsed = credentialsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ detail: "Invalid credentials." }, 400);
    }
    const sql = getSql(c.env);
    const identifier = parsed.data.identifier;
    const rows =
      await sql`    SELECT u.id AS id, u.username, u.email, u.password, u.first_name, u.last_name,           u.date_joined, u.is_active, u.is_staff, u.is_superuser,           p.email_verified, p.role, p.first_login_at    FROM auth_user u    LEFT JOIN learning_userprofile p ON p.user_id = u.id    WHERE u.username = ${identifier} OR lower(u.email) = ${normalizeEmail(identifier)}    ORDER BY (u.username = ${identifier}) DESC, u.id ASC    LIMIT 1  `;
    const user = rows[0];
    if (!user || !user.is_active) {
      return c.json({ detail: "Invalid credentials." }, 401);
    }
    // Accounts created by the old Django backend store 870,000-1,500,000
    // PBKDF2 iterations, which the Workers runtime refuses. Rather than telling
    // those people their password is wrong, send them to a one-time reset.
    if (needsPasswordReset(user.password)) {
      return c.json(
        {
          detail:
            "This account was created before the move to the new platform, so its password needs a one-time reset.",
          code: "password_reset_required",
          email: user.email ?? "",
          can_reset: Boolean(user.email),
        },
        409,
      );
    }
    const ok = await verifyPassword(parsed.data.password, user.password);
    if (!ok) {
      return c.json({ detail: "Invalid credentials." }, 401);
    }
    const requireEmailVerification = c.env.AUTH_REQUIRE_EMAIL_VERIFICATION === "true";
    if (requireEmailVerification && !user.is_staff && !user.email_verified) {
      return c.json(
        {
          detail:
            "Confirm your email address before signing in. We can send you a new verification link.",
          code: "email_not_verified",
          email: user.email,
          can_resend: Boolean(user.email),
        },
        403,
      );
    }
    const userId = Number(user.id);
    const effectiveRole = user.role ?? (user.is_staff ? "admin" : "student");
    await sql`UPDATE auth_user SET last_login = now() WHERE id = ${userId}`;
    if (!user.first_login_at) {
      await sql`      UPDATE learning_userprofile SET first_login_at = now()      WHERE user_id = ${userId} AND first_login_at IS NULL    `;
    }
    const access = await signAccessToken(c.env, {
      sub: String(userId),
      role: effectiveRole,
      email_verified: Boolean(user.email_verified),
    });
    const refresh = await signRefreshToken(c.env, String(userId));
    await recordOutstandingToken(sql, userId, refresh.jti, refresh.token, refresh.expiresAt);
    setRefreshCookie(c, refresh.token);
    return c.json({
      ...sessionPayload(c.env),
      access,
      user: {
        id: userId,
        username: user.username,
        email: user.email,
        first_name: user.first_name ?? "",
        last_name: user.last_name ?? "",
        full_name:
          (String(user.first_name ?? "") + " " + String(user.last_name ?? "")).trim() ||
          String(user.username ?? ""),
        date_joined: String(user.date_joined ?? ""),
        role: effectiveRole,
        email_verified: Boolean(user.email_verified),
        is_super_admin: Boolean(user.is_staff || user.is_superuser),
      },
    });
  },
);
/** POST /api/auth/logout/ — validates CSRF, blacklists refresh cookie, clears cookie. */
auth.post(
  "/logout/",
  async (c) => {
    if (!requireDoubleSubmitCsrf(c)) {
      return c.json({ detail: "CSRF verification failed. Reload the page and try again." }, 403);
    }
    const rawRefresh = getCookie(c, refreshCookieName(c.env));
    if (rawRefresh) {
      const claims = await verifyRefreshToken(c.env, rawRefresh);
      if (claims) {
        const sql = getSql(c.env);
        await blacklistTokenByJti(sql, claims.jti);
      }
    }
    clearRefreshCookie(c);
    return c.json({ detail: "Signed out." });
  },
);
/** POST /api/auth/token/refresh/ — validates CSRF, rotates refresh cookie, issues fresh access token. */
auth.post(
  "/token/refresh/",
  async (c) => {
    if (!requireDoubleSubmitCsrf(c)) {
      return c.json({ detail: "CSRF verification failed. Reload the page and try again." }, 403);
    }
    const rawRefresh = getCookie(c, refreshCookieName(c.env));
    if (!rawRefresh) {
      return c.json({ detail: "No refresh token." }, 401);
    }
    const claims = await verifyRefreshToken(c.env, rawRefresh);
    if (!claims) {
      clearRefreshCookie(c);
      return c.json({ detail: "Session expired. Sign in again." }, 401);
    }
    const sql = getSql(c.env);
    if (await isTokenBlacklisted(sql, claims.jti)) {
      clearRefreshCookie(c);
      return c.json({ detail: "Session expired. Sign in again." }, 401);
    }
    const userId = Number(claims.sub);
    const rows =
      await sql`    SELECT u.id, u.is_active, u.is_staff, u.is_superuser, p.role, p.email_verified    FROM auth_user u    LEFT JOIN learning_userprofile p ON p.user_id = u.id    WHERE u.id = ${userId}    LIMIT 1  `;
    const user = rows[0];
    if (!user || !user.is_active) {
      clearRefreshCookie(c);
      return c.json({ detail: "Session expired. Sign in again." }, 401);
    }
    await blacklistTokenByJti(sql, claims.jti);
    const nextRefresh = await signRefreshToken(c.env, String(userId));
    await recordOutstandingToken(
      sql,
      userId,
      nextRefresh.jti,
      nextRefresh.token,
      nextRefresh.expiresAt,
    );
    setRefreshCookie(c, nextRefresh.token);
    const access = await signAccessToken(c.env, {
      sub: String(userId),
      role: user.role ?? (user.is_staff ? "admin" : "student"),
      email_verified: Boolean(user.email_verified),
    });
    return c.json({ ...sessionPayload(c.env), access });
  },
);
/** POST /api/auth/resend-verification/ — issues a fresh verification link for unverified accounts. */
auth.post(
  "/resend-verification/",
  async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const rawEmail = typeof body.email === "string" ? body.email.trim() : "";
    const authedUserId = c.get("userId");
    const sql = getSql(c.env);
    let userRow: Record<string, any> | undefined;
    if (authedUserId) {
      const rows =
        await sql`      SELECT u.id, u.email, p.email_verified      FROM auth_user u      LEFT JOIN learning_userprofile p ON p.user_id = u.id      WHERE u.id = ${Number(authedUserId)}      LIMIT 1    `;
      userRow = rows[0];
    } else if (rawEmail) {
      const rows =
        await sql`      SELECT u.id, u.email, p.email_verified      FROM auth_user u      LEFT JOIN learning_userprofile p ON p.user_id = u.id      WHERE lower(u.email) = ${normalizeEmail(rawEmail)}      ORDER BY u.id ASC      LIMIT 1    `;
      userRow = rows[0];
    } else {
      return c.json({ detail: "Email is required." }, 400);
    }
    if (userRow && !userRow.email_verified && userRow.email) {
      const userId = Number(userRow.id);
      await sql`      UPDATE learning_emailverificationtoken      SET used_at = now()      WHERE user_id = ${userId} AND used_at IS NULL    `;
      const rawToken = randomToken();
      const tokenHash = await hashToken(rawToken);
      await sql`      INSERT INTO learning_emailverificationtoken (user_id, token_hash, created_at, expires_at)      VALUES (${userId}, ${tokenHash}, now(), now() + ${TOKEN_TTL_MS} * interval '1 millisecond')    `;
      const siteUrl = applicationBaseUrl(c.env);
      await sendEmail(c.env, verificationEmail(String(userRow.email), rawToken, siteUrl));
    }
    return c.json({
      detail: "If that account exists and still needs verification, a new link was sent.",
    });
  },
);
/** POST /api/auth/change-password/ — changes password for the signed-in user. */
auth.post(
  "/change-password/",
  requireAuth,
  async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
    const newPassword = typeof body.new_password === "string" ? body.new_password : "";
    const confirmPassword =
      typeof body.confirm_password === "string" ? body.confirm_password : newPassword;
    if (!currentPassword || !newPassword) {
      return c.json({ detail: "Current password and new password are required." }, 400);
    }
    if (newPassword.length < 8) {
      return c.json({ detail: "Password must be at least 8 characters." }, 400);
    }
    if (newPassword !== confirmPassword) {
      return c.json({ detail: "Passwords do not match." }, 400);
    }
    const sql = getSql(c.env);
    const userId = Number(c.get("userId"));
    const rows = await sql`    SELECT id, password FROM auth_user WHERE id = ${userId} LIMIT 1  `;
    const user = rows[0];
    if (!user) return c.json({ detail: "Not found." }, 404);
    const ok = await verifyPassword(currentPassword, String(user.password));
    if (!ok) {
      return c.json({ detail: "Current password is incorrect." }, 400);
    }
    const newHash = await hashPassword(newPassword);
    await sql`UPDATE auth_user SET password = ${newHash} WHERE id = ${userId}`;
    await sql`    INSERT INTO token_blacklist_blacklistedtoken (token_id, blacklisted_at)    SELECT id, now()    FROM token_blacklist_outstandingtoken    WHERE user_id = ${userId}    ON CONFLICT DO NOTHING  `.catch(
      () => undefined,
    );
    return c.json({ detail: "Password updated." });
  },
);
/** POST /api/auth/verify-email/ — confirms an email verification token. */
auth.post(
  "/verify-email/",
  async (c) => {
    const sql = getSql(c.env);
    const body = await c.req.json().catch(() => ({}));
    const token = typeof body.token === "string" ? body.token : "";
    if (!token) {
      return c.json({ detail: "Token is required." }, 400);
    }
    const tokenHash = await hashToken(token);
    const rows =
      await sql`    SELECT ev.user_id, ev.used_at, ev.expires_at    FROM learning_emailverificationtoken ev    WHERE ev.token_hash = ${tokenHash}    ORDER BY ev.created_at DESC    LIMIT 1  `;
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
    const consumed = await sql.begin(async (tx) => {
      const consumedRows =
        await tx`UPDATE learning_emailverificationtoken
                 SET used_at = now()
                 WHERE token_hash = ${tokenHash}
                   AND used_at IS NULL
                   AND expires_at > now()
                 RETURNING user_id`;
      if (!consumedRows[0]) return null;
      await tx`UPDATE learning_userprofile
               SET email_verified = true, email_verified_at = now()
               WHERE user_id = ${userId}`;
      return consumedRows[0];
    });
    if (!consumed) {
      return c.json({ detail: "Verification token is invalid, expired, or already used." }, 400);
    }
    // the profile table above is the source of truth for verification state.
    const meRows =
      await sql`    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,           u.date_joined,           p.role, p.email_verified, p.xp_points, p.level,           p.email_verified_at, p.last_active_at, p.created_at,           p.avatar, p.bio, p.institution, p.education_level,           p.github_url, p.linkedin_url,           p.notification_preferences, p.location, p.website_url,           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,           p.longest_streak    FROM auth_user u    LEFT JOIN learning_userprofile p ON p.user_id = u.id    WHERE u.id = ${userId}    LIMIT 1  `;
    const userRow = meRows[0];
    if (!userRow) return c.json({ detail: "Not found." }, 404);
    return c.json({
      detail: "Email verified.",
      user: mePayload(userRow as UserRow, userRow as UserRow),
    });
  },
);
/** POST /api/auth/password-reset/ — requests a password reset email. */
auth.post(
  "/password-reset/",
  async (c) => {
    const sql = getSql(c.env);
    const body = await c.req.json().catch(() => ({}));
    const identifier = typeof body.email === "string" ? body.email.trim() : "";
    if (!identifier) {
      return c.json({ detail: "Email is required." }, 400);
    }
    // Accept either the address or the username so the sign-in page's prefill
    // works whichever one the person typed.
    const rows =
      await sql`    SELECT u.id, u.email FROM auth_user u    WHERE lower(u.email) = ${normalizeEmail(identifier)} OR u.username = ${identifier}    ORDER BY u.id ASC    LIMIT 1  `;
    const user = rows[0];
    if (user && user.email) {
      const userId = Number(user.id);
      const rawToken = randomToken();
      const tokenHash = await hashToken(rawToken);
      await sql`UPDATE learning_passwordresettoken
                SET used_at = now()
                WHERE user_id = ${userId} AND used_at IS NULL`;
      await sql`      INSERT INTO learning_passwordresettoken (user_id, token_hash, created_at, expires_at)      VALUES (${userId}, ${tokenHash}, now(), now() + ${TOKEN_TTL_MS} * interval '1 millisecond')    `;
      const siteUrl = applicationBaseUrl(c.env);
      const emailResult = await sendEmail(
        c.env,
        passwordResetEmail(String(user.email), rawToken, siteUrl),
      ); // Intentionally not surfacing whether the send succeeded.
      void emailResult;
    }
    return c.json({ detail: "If an account exists for that email, a reset link was sent." });
  },
);
/** POST /api/auth/password-reset/confirm/ — confirms a password reset. */
auth.post(
  "/password-reset/confirm/",
  async (c) => {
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
    const rows =
      await sql`    SELECT pr.user_id, pr.used_at, pr.expires_at    FROM learning_passwordresettoken pr    WHERE pr.token_hash = ${tokenHash}    ORDER BY pr.created_at DESC    LIMIT 1  `;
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
    const consumed = await sql.begin(async (tx) => {
      const consumedRows =
        await tx`UPDATE learning_passwordresettoken
                 SET used_at = now()
                 WHERE token_hash = ${tokenHash}
                   AND used_at IS NULL
                   AND expires_at > now()
                 RETURNING user_id`;
      if (!consumedRows[0]) return null;
      await tx`UPDATE auth_user SET password = ${newHash} WHERE id = ${userId}`;
      await tx`DELETE FROM token_blacklist_outstandingtoken WHERE user_id = ${userId}`;
      return consumedRows[0];
    });
    if (!consumed) {
      return c.json({ detail: "Reset token is invalid, expired, or already used." }, 400);
    }
    return c.json({ detail: "Password reset. You can sign in now." });
  },
);
/** GET /api/auth/me/ — current user, nested user/profile shape. */
auth.get(
  "/me/",
  requireAuth,
  async (c) => {
    const sql = getSql(c.env);
    const userId = Number(c.get("userId"));
    const rows =
      await sql`    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,           u.date_joined,           p.role, p.email_verified, p.xp_points, p.level,           p.email_verified_at, p.last_active_at, p.created_at,           p.avatar, p.bio, p.institution, p.education_level,           p.github_url, p.linkedin_url,           p.notification_preferences, p.location, p.website_url,           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,           p.longest_streak    FROM auth_user u    LEFT JOIN learning_userprofile p ON p.user_id = u.id    WHERE u.id = ${userId}    LIMIT 1  `;
    const userRow = rows[0];
    if (!userRow) return c.json({ detail: "Not found." }, 404);
    return c.json(mePayload(userRow as UserRow, userRow as UserRow));
  },
);
/** PATCH /api/auth/me/ — update profile fields the frontend allows. */
auth.patch(
  "/me/",
  requireAuth,
  async (c) => {
    const sql = getSql(c.env);
    const userId = Number(c.get("userId"));
    const data = await c.req.json().catch(() => ({}));
    const allowed: Record<string, unknown> = {};
    for (const key of [
      "first_name",
      "last_name",
      "bio",
      "location",
      "institution",
      "github_url",
      "linkedin_url",
      "website_url",
      "education_level",
      "is_profile_public",
      "show_badges",
      "show_activity",
      "show_courses",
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
      if (data.first_name) {
        userSets.push(`first_name = $${++idx}`);
        userVals.push(data.first_name);
      }
      if (data.last_name) {
        userSets.push(`last_name = $${++idx}`);
        userVals.push(data.last_name);
      }
      if (userSets.length) {
        await (sql.unsafe as any)(
          `UPDATE auth_user SET ${userSets.join(", ")} WHERE id = $${++idx}`,
          [...userVals, userId],
        );
      }
    }
    const rows =
      await sql`    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_staff,           u.date_joined,           p.role, p.email_verified, p.xp_points, p.level,           p.email_verified_at, p.last_active_at, p.created_at,           p.avatar, p.bio, p.institution, p.education_level,           p.github_url, p.linkedin_url,           p.notification_preferences, p.location, p.website_url,           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,           p.longest_streak    FROM auth_user u    LEFT JOIN learning_userprofile p ON p.user_id = u.id    WHERE u.id = ${userId}    LIMIT 1  `;
    return c.json(mePayload(rows[0] as UserRow, rows[0] as UserRow));
  },
);
export default auth;
