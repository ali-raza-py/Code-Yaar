import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import {
  buildMediaUrl,
  deleteR2Object,
  putR2Object,
  validateImageUpload,
} from "../../storage/r2";

type Row = Record<string, any>;

const notifications = new Hono<AppEnv>();

const VALID_CATEGORIES = new Set([
  "learning",
  "competition",
  "account",
  "announcement",
]);

const BOOLEAN_PREF_KEYS = [
  "lesson_completed",
  "achievement_unlocked",
  "certificate_issued",
  "competition_updates",
  "announcements",
  "marketing_emails",
  "email_lesson_completed",
  "email_achievement_unlocked",
  "email_certificate_issued",
  "email_competition_updates",
  "email_announcements",
];

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function effectivePreferences(raw: unknown): Record<string, unknown> {
  const stored =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out: Record<string, unknown> = {};
  for (const key of BOOLEAN_PREF_KEYS) {
    out[key] = typeof stored[key] === "boolean" ? stored[key] : true;
  }
  const digest = stored.email_digest;
  out.email_digest =
    digest === "daily" || digest === "weekly" || digest === "none"
      ? digest
      : "none";
  return out;
}

/** GET /api/notifications/ */
notifications.get("/notifications/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const statusFilter = c.req.query("status")?.trim() || null;
  const category = c.req.query("category")?.trim() || null;

  if (category && !VALID_CATEGORIES.has(category)) {
    return c.json({ detail: "Unknown category." }, 400);
  }

  const rawPage = Number(c.req.query("page") ?? "1");
  const rawSize = Number(c.req.query("page_size") ?? "20");
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.min(Math.floor(rawSize), 100) : 20;
  const offset = (page - 1) * pageSize;

  const [unreadRows, countRows, rows] = await Promise.all([
    sql`
      SELECT count(*)::int AS unread
      FROM learning_usernotification
      WHERE user_id = ${userId} AND read_at IS NULL
    `,
    sql`
      SELECT count(*)::int AS total
      FROM learning_usernotification
      WHERE user_id = ${userId}
        AND (${statusFilter === "unread"}::boolean = false OR read_at IS NULL)
        AND (${statusFilter === "read"}::boolean = false OR read_at IS NOT NULL)
        AND (${category}::text IS NULL OR category = ${category})
    `,
    sql`
      SELECT id, type, category, title, body, link, read_at, created_at,
             related_object_type, related_object_id
      FROM learning_usernotification
      WHERE user_id = ${userId}
        AND (${statusFilter === "unread"}::boolean = false OR read_at IS NULL)
        AND (${statusFilter === "read"}::boolean = false OR read_at IS NOT NULL)
        AND (${category}::text IS NULL OR category = ${category})
      ORDER BY created_at DESC
      LIMIT ${pageSize} OFFSET ${offset}
    `,
  ]);

  const count = num(countRows[0]?.total);
  const totalPages = Math.max(1, Math.ceil(count / pageSize));

  return c.json({
    results: rows.map((r: Row) => ({
      id: num(r.id),
      type: r.type,
      category: r.category,
      title: r.title,
      body: r.body ?? "",
      link: r.link ?? "",
      read: r.read_at != null,
      read_at: iso(r.read_at),
      created_at: iso(r.created_at),
      related_object_type: r.related_object_type ?? "",
      related_object_id: r.related_object_id ?? "",
    })),
    unread_count: num(unreadRows[0]?.unread),
    next: page < totalPages,
    previous: page > 1,
    count,
    total_pages: totalPages,
  });
});

/** GET /api/notifications/unread-count/ */
notifications.get("/notifications/unread-count/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    SELECT count(*)::int AS unread
    FROM learning_usernotification
    WHERE user_id = ${userId} AND read_at IS NULL
  `;
  return c.json({ unread_count: num(rows[0]?.unread) });
});

/** POST /api/notifications/read-all/ */
notifications.post("/notifications/read-all/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    UPDATE learning_usernotification
    SET read_at = now()
    WHERE user_id = ${userId} AND read_at IS NULL
    RETURNING id
  `;
  return c.json({ marked_read: rows.length });
});

/** POST /api/notifications/:id/read/ */
notifications.post("/notifications/:id/read/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ detail: "Not found." }, 404);
  }
  const rows = await sql`
    UPDATE learning_usernotification
    SET read_at = COALESCE(read_at, now())
    WHERE id = ${id} AND user_id = ${userId}
    RETURNING id
  `;
  if (!rows[0]) return c.json({ detail: "Not found." }, 404);
  return c.json({ id: num(rows[0].id), unread: false });
});

/** DELETE /api/notifications/:id/ */
notifications.delete("/notifications/:id/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ detail: "Not found." }, 404);
  }
  const rows = await sql`
    DELETE FROM learning_usernotification
    WHERE id = ${id} AND user_id = ${userId}
    RETURNING id
  `;
  if (!rows[0]) return c.json({ detail: "Not found." }, 404);
  return c.body(null, 204);
});

async function handlePreferencesUpdate(
  env: AppEnv["Bindings"],
  userId: number,
  body: Record<string, unknown>,
) {
  const sql = getSql(env);
  const rows = await sql`
    SELECT notification_preferences
    FROM learning_userprofile
    WHERE user_id = ${userId}
    LIMIT 1
  `;
  const current =
    rows[0]?.notification_preferences &&
    typeof rows[0].notification_preferences === "object"
      ? { ...(rows[0].notification_preferences as Record<string, unknown>) }
      : {};

  for (const key of BOOLEAN_PREF_KEYS) {
    if (typeof body[key] === "boolean") {
      current[key] = body[key];
    }
  }
  if (
    body.email_digest === "none" ||
    body.email_digest === "daily" ||
    body.email_digest === "weekly"
  ) {
    current.email_digest = body.email_digest;
  }

  await sql`
    UPDATE learning_userprofile
    SET notification_preferences = ${JSON.stringify(current)}::jsonb,
        updated_at = now()
    WHERE user_id = ${userId}
  `;
  return effectivePreferences(current);
}

/** GET & PATCH /api/notifications/preferences/ */
notifications.get("/notifications/preferences/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    SELECT notification_preferences
    FROM learning_userprofile
    WHERE user_id = ${userId}
    LIMIT 1
  `;
  return c.json({
    notification_preferences: effectivePreferences(rows[0]?.notification_preferences),
  });
});

notifications.patch("/notifications/preferences/", requireAuth, async (c) => {
  const userId = Number(c.get("userId"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const prefs = await handlePreferencesUpdate(c.env, userId, body);
  return c.json({ notification_preferences: prefs });
});

/** PATCH /api/profile/preferences/ */
notifications.patch("/profile/preferences/", requireAuth, async (c) => {
  const userId = Number(c.get("userId"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const prefs = await handlePreferencesUpdate(c.env, userId, body);
  return c.json({ notification_preferences: prefs });
});

/** POST & DELETE /api/profile/avatar/ — R2-backed avatar upload/removal. */
notifications.post("/profile/avatar/", requireAuth, async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ detail: "Media storage (R2_BUCKET) is not configured." }, 503);
  }
  const form = await c.req.formData().catch(() => null);
  const file = (form?.get("file") ?? null) as unknown as File | null;
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
    return c.json({ file: ["An image file is required."] }, 400);
  }
  const validation = validateImageUpload(file);
  if (!validation.ok) {
    return c.json({ file: [validation.detail] }, 400);
  }

  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const existingRows = await sql`
    SELECT avatar FROM learning_userprofile WHERE user_id = ${userId} LIMIT 1
  `;
  const oldAvatar = existingRows[0]?.avatar ? String(existingRows[0].avatar) : "";

  const key = `avatars/avatar_${userId}_${crypto.randomUUID().replace(/-/g, "")}.${validation.ext}`;
  const bytes = await file.arrayBuffer();
  await putR2Object(c.env, key, bytes, validation.contentType);

  await sql`
    UPDATE learning_userprofile
    SET avatar = ${key}, updated_at = now()
    WHERE user_id = ${userId}
  `;

  if (oldAvatar && !oldAvatar.startsWith("http")) {
    await deleteR2Object(c.env, oldAvatar).catch(() => undefined);
  }

  return c.json({ avatar: buildMediaUrl(c.env, key) ?? "" });
});

notifications.delete("/profile/avatar/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const existingRows = await sql`
    SELECT avatar FROM learning_userprofile WHERE user_id = ${userId} LIMIT 1
  `;
  const oldAvatar = existingRows[0]?.avatar ? String(existingRows[0].avatar) : "";

  await sql`
    UPDATE learning_userprofile
    SET avatar = '', updated_at = now()
    WHERE user_id = ${userId}
  `;

  if (oldAvatar && !oldAvatar.startsWith("http") && c.env.R2_BUCKET) {
    await deleteR2Object(c.env, oldAvatar).catch(() => undefined);
  }

  return c.json({ avatar: "", detail: "Profile picture removed." });
});

export default notifications;
