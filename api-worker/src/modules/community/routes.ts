import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { parsePage, paginate } from "../../utils/pagination";
import { buildMediaUrl } from "../../storage/r2";

type Row = Record<string, any>;

const community = new Hono<AppEnv>();

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function competitionStatus(r: Row): string {
  const now = Date.now();
  const regStart = r.registration_start ? new Date(r.registration_start).getTime() : 0;
  const regEnd = r.registration_deadline ? new Date(r.registration_deadline).getTime() : 0;
  const compStart = r.competition_start ? new Date(r.competition_start).getTime() : 0;
  const subEnd = r.submission_deadline ? new Date(r.submission_deadline).getTime() : 0;
  if (regStart && now < regStart) return "upcoming";
  if (regEnd && now <= regEnd) return "registration_open";
  if (compStart && subEnd && now >= compStart && now <= subEnd) return "ongoing";
  if (subEnd && now > subEnd) return "completed";
  return "upcoming";
}

/** GET /api/competitions/ */
community.get("/competitions/", async (c) => {
  const sql = getSql(c.env);
  const userId = c.get("userId") ?? null;
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const category = c.req.query("category")?.trim() || null;
  const difficulty = c.req.query("difficulty")?.trim() || null;
  const format = c.req.query("format")?.trim() || null;
  const search = c.req.query("search")?.trim() || null;
  const searchPattern = search ? `%${search}%` : null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_competition comp
    WHERE comp.is_published = true AND comp.is_archived = false
      AND (${category}::text IS NULL OR comp.category = ${category})
      AND (${difficulty}::text IS NULL OR comp.difficulty = ${difficulty})
      AND (${format}::text IS NULL OR comp.format = ${format})
      AND (${searchPattern}::text IS NULL OR comp.title ILIKE ${searchPattern} OR comp.short_description ILIKE ${searchPattern})
  `;
  const rows = await sql`
    SELECT comp.*,
           u.username AS organizer_username,
           COUNT(DISTINCT cr.id) FILTER (
             WHERE cr.registration_status IN ('registered', 'approved')
           )::int AS participant_count,
           (
             SELECT cr2.registration_status
             FROM learning_competitionregistration cr2
             WHERE cr2.competition_id = comp.id AND cr2.user_id = ${userId}
             LIMIT 1
           ) AS current_registration_status
    FROM learning_competition comp
    LEFT JOIN auth_user u ON u.id = comp.organizer_id
    LEFT JOIN learning_competitionregistration cr ON cr.competition_id = comp.id
    WHERE comp.is_published = true AND comp.is_archived = false
      AND (${category}::text IS NULL OR comp.category = ${category})
      AND (${difficulty}::text IS NULL OR comp.difficulty = ${difficulty})
      AND (${format}::text IS NULL OR comp.format = ${format})
      AND (${searchPattern}::text IS NULL OR comp.title ILIKE ${searchPattern} OR comp.short_description ILIKE ${searchPattern})
    GROUP BY comp.id, u.username
    ORDER BY comp.created_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    short_description: r.short_description ?? "",
    category: r.category,
    difficulty: r.difficulty,
    format: r.format,
    delivery_mode: r.delivery_mode,
    status: competitionStatus(r),
    banner_image: buildMediaUrl(c.env, r.banner_image),
    organizer_username: r.organizer_username ?? null,
    participant_count: num(r.participant_count),
    participant_limit: r.participant_limit != null ? num(r.participant_limit) : null,
    current_registration_status: userId ? (r.current_registration_status ?? null) : null,
    registration_start: iso(r.registration_start),
    registration_deadline: iso(r.registration_deadline),
    competition_start: iso(r.competition_start),
    submission_deadline: iso(r.submission_deadline),
    created_at: iso(r.created_at),
  }));

  return c.json(paginate(c, num(countRows[0]?.total), results, pageQuery));
});

/** GET /api/competitions/mine/ */
community.get("/competitions/mine/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    SELECT comp.*,
           COUNT(DISTINCT cr_all.id)::int AS participant_count,
           cr_me.registration_status AS current_registration_status
    FROM learning_competition comp
    JOIN learning_competitionregistration cr_me
      ON cr_me.competition_id = comp.id AND cr_me.user_id = ${userId}
    LEFT JOIN learning_competitionregistration cr_all
      ON cr_all.competition_id = comp.id
    GROUP BY comp.id, cr_me.registration_status
    ORDER BY comp.created_at DESC
  `;
  return c.json(
    rows.map((r: Row) => ({
      id: num(r.id),
      title: r.title,
      slug: r.slug,
      short_description: r.short_description ?? "",
      status: competitionStatus(r),
      participant_count: num(r.participant_count),
      current_registration_status: r.current_registration_status,
      registration_deadline: iso(r.registration_deadline),
      competition_start: iso(r.competition_start),
    })),
  );
});

/** GET /api/competitions/:slug/ */
community.get("/competitions/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug") ?? "";
  const userId = c.get("userId") ?? null;
  const rows = await sql`
    SELECT comp.*,
           u.username AS organizer_username,
           COUNT(DISTINCT cr.id) FILTER (
             WHERE cr.registration_status IN ('registered', 'approved')
           )::int AS participant_count,
           (
             SELECT cr2.registration_status
             FROM learning_competitionregistration cr2
             WHERE cr2.competition_id = comp.id AND cr2.user_id = ${userId}
             LIMIT 1
           ) AS current_registration_status
    FROM learning_competition comp
    LEFT JOIN auth_user u ON u.id = comp.organizer_id
    LEFT JOIN learning_competitionregistration cr ON cr.competition_id = comp.id
    WHERE comp.slug = ${slug} AND comp.is_published = true AND comp.is_archived = false
    GROUP BY comp.id, u.username
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json({
    ...r,
    id: num(r.id),
    status: competitionStatus(r),
    banner_image: buildMediaUrl(c.env, r.banner_image),
    participant_count: num(r.participant_count),
    current_registration_status: userId ? (r.current_registration_status ?? null) : null,
    registration_start: iso(r.registration_start),
    registration_deadline: iso(r.registration_deadline),
    competition_start: iso(r.competition_start),
    submission_deadline: iso(r.submission_deadline),
    created_at: iso(r.created_at),
  });
});

/** GET /api/competitions/:slug/registration-form/ */
community.get("/competitions/:slug/registration-form/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug") ?? "";
  const compRows = await sql`
    SELECT id FROM learning_competition
    WHERE slug = ${slug} AND is_published = true AND is_archived = false
    LIMIT 1
  `;
  if (!compRows[0]) return c.json({ detail: "Not found." }, 404);

  const fields = await sql`
    SELECT id, label, field_name, field_type, required, placeholder, help_text, options, "order"
    FROM learning_registrationformfield
    WHERE competition_id = ${num(compRows[0].id)} AND is_active = true
    ORDER BY "order" ASC, id ASC
  `;
  return c.json(fields.map((f: Row) => ({ ...f, id: num(f.id), order: num(f.order) })));
});

/** POST /api/competitions/:slug/register/ */
community.post("/competitions/:slug/register/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const compRows = await sql`
    SELECT * FROM learning_competition
    WHERE slug = ${slug} AND is_published = true AND is_archived = false
    LIMIT 1
  `;
  const comp = compRows[0];
  if (!comp) return c.json({ detail: "Not found." }, 404);
  const compId = num(comp.id);

  const statusNow = competitionStatus(comp);
  if (statusNow !== "registration_open") {
    return c.json({ detail: "Registration is not open for this competition." }, 400);
  }

  if (comp.competition_rules && body.rules_accepted !== true) {
    return c.json(
      { detail: "You must accept the competition rules before registering." },
      400,
    );
  }

  if (comp.participant_limit) {
    const countRows = await sql`
      SELECT count(*)::int AS cnt
      FROM learning_competitionregistration
      WHERE competition_id = ${compId} AND registration_status IN ('registered', 'approved')
    `;
    if (num(countRows[0]?.cnt) >= num(comp.participant_limit)) {
      return c.json({ detail: "This competition is full." }, 400);
    }
  }

  const regData =
    body.registration_data && typeof body.registration_data === "object"
      ? body.registration_data
      : {};

  const rows = await sql`
    INSERT INTO learning_competitionregistration
      (competition_id, user_id, registration_status, registration_data, rules_accepted, created_at, updated_at)
    VALUES
      (${compId}, ${userId}, 'registered', ${JSON.stringify(regData)}::jsonb, ${Boolean(body.rules_accepted)}, now(), now())
    ON CONFLICT (competition_id, user_id) DO UPDATE SET
      registration_data = EXCLUDED.registration_data,
      updated_at = now()
    RETURNING id, registration_status, created_at
  `;

  return c.json(
    {
      id: num(rows[0]?.id),
      competition: compId,
      registration_status: rows[0]?.registration_status ?? "registered",
      created_at: iso(rows[0]?.created_at),
    },
    201,
  );
});

/** GET /api/announcements/ & /api/announcements/:slug/ */
community.get("/announcements/", async (c) => {
  const sql = getSql(c.env);
  const role = c.get("role");
  const userId = c.get("userId");
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const category = c.req.query("category")?.trim() || null;

  const audiences = ["all"];
  if (userId) {
    if (!role || role === "student") audiences.push("students");
    if (role === "instructor" || role === "mentor") audiences.push("instructors");
    if (role === "admin" || c.get("isSuperuser")) audiences.push("admins");
  }

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_announcement
    WHERE status = 'published'
      AND (scheduled_at IS NULL OR scheduled_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
      AND target_audience IN ${sql(audiences)}
      AND (${category}::text IS NULL OR category = ${category})
  `;
  const rows = await sql`
    SELECT *
    FROM learning_announcement
    WHERE status = 'published'
      AND (scheduled_at IS NULL OR scheduled_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
      AND target_audience IN ${sql(audiences)}
      AND (${category}::text IS NULL OR category = ${category})
    ORDER BY published_at DESC NULLS LAST, created_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  if (!userId) c.header("Cache-Control", "public, max-age=120");
  return c.json(
    paginate(
      c,
      num(countRows[0]?.total),
      rows.map((r: Row) => ({
        ...r,
        id: num(r.id),
        published_at: iso(r.published_at),
        created_at: iso(r.created_at),
      })),
      pageQuery,
    ),
  );
});

community.get("/announcements/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug") ?? "";
  const rows = await sql`
    SELECT * FROM learning_announcement
    WHERE slug = ${slug} AND status = 'published'
      AND (scheduled_at IS NULL OR scheduled_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json({
    ...r,
    id: num(r.id),
    published_at: iso(r.published_at),
    created_at: iso(r.created_at),
  });
});

/** GET /api/platform-updates/ & /api/platform-updates/:slug/ */
community.get("/platform-updates/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const category = c.req.query("category")?.trim() || null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_platformupdate
    WHERE status = 'published' AND published_at IS NOT NULL
      AND (${category}::text IS NULL OR category = ${category})
  `;
  const rows = await sql`
    SELECT id, slug, title, version, category, summary, content, change_list,
           cover_image, target_audience, published_at, created_at
    FROM learning_platformupdate
    WHERE status = 'published' AND published_at IS NOT NULL
      AND (${category}::text IS NULL OR category = ${category})
    ORDER BY published_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  c.header("Cache-Control", "public, max-age=900");
  return c.json(
    paginate(
      c,
      num(countRows[0]?.total),
      rows.map((r: Row) => ({
        ...r,
        id: num(r.id),
        cover_image: buildMediaUrl(c.env, r.cover_image),
        published_at: iso(r.published_at),
        created_at: iso(r.created_at),
      })),
      pageQuery,
    ),
  );
});

community.get("/platform-updates/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug") ?? "";
  const rows = await sql`
    SELECT id, slug, title, version, category, summary, content, change_list,
           cover_image, target_audience, published_at, created_at
    FROM learning_platformupdate
    WHERE slug = ${slug} AND status = 'published' AND published_at IS NOT NULL
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json({
    ...r,
    id: num(r.id),
    cover_image: buildMediaUrl(c.env, r.cover_image),
    published_at: iso(r.published_at),
    created_at: iso(r.created_at),
  });
});

export default community;
