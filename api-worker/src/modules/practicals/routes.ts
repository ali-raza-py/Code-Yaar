import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { parsePage, paginate } from "../../utils/pagination";

type Row = Record<string, any>;

const practicals = new Hono<AppEnv>();

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/** GET /api/practical-classes/ */
practicals.get("/practical-classes/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_practicalclass
    WHERE is_active = true AND is_published = true
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT pc.id, pc.title, pc.slug, pc.description, pc.order, pc.is_active, pc.is_published,
           COUNT(DISTINCT ps.id) FILTER (WHERE ps.is_active = true)::int AS active_subject_count
    FROM learning_practicalclass pc
    LEFT JOIN learning_practicalsubject ps ON ps.practical_class_id = pc.id
    WHERE pc.is_active = true AND pc.is_published = true
    GROUP BY pc.id
    ORDER BY pc.order ASC, pc.title ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    order: num(r.order),
    active_subject_count: num(r.active_subject_count),
  }));

  c.header("Cache-Control", "public, max-age=600");
  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/practical-classes/:slug/ */
practicals.get("/practical-classes/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug");
  const rows = await sql`
    SELECT pc.id, pc.title, pc.slug, pc.description, pc.order,
           COUNT(DISTINCT ps.id) FILTER (WHERE ps.is_active = true)::int AS active_subject_count
    FROM learning_practicalclass pc
    LEFT JOIN learning_practicalsubject ps ON ps.practical_class_id = pc.id
    WHERE pc.slug = ${slug} AND pc.is_active = true AND pc.is_published = true
    GROUP BY pc.id
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    order: num(r.order),
    active_subject_count: num(r.active_subject_count),
  });
});

/** GET /api/practical-subjects/ */
practicals.get("/practical-subjects/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const classSlug = c.req.query("class")?.trim() || null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_practicalsubject ps
    JOIN learning_practicalclass pc ON pc.id = ps.practical_class_id
    WHERE pc.is_active = true AND pc.is_published = true AND ps.is_active = true
      AND (${classSlug}::text IS NULL OR pc.slug = ${classSlug})
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT ps.id, ps.title, ps.slug, ps.description, ps.order,
           pc.id AS class_id, pc.title AS class_title, pc.slug AS class_slug,
           COUNT(DISTINCT p.id) FILTER (WHERE p.is_active = true AND p.is_published = true)::int AS published_practical_count
    FROM learning_practicalsubject ps
    JOIN learning_practicalclass pc ON pc.id = ps.practical_class_id
    LEFT JOIN learning_practical p ON p.subject_id = ps.id
    WHERE pc.is_active = true AND pc.is_published = true AND ps.is_active = true
      AND (${classSlug}::text IS NULL OR pc.slug = ${classSlug})
    GROUP BY ps.id, pc.id
    ORDER BY pc.id ASC, ps.order ASC, ps.title ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    order: num(r.order),
    practical_class: num(r.class_id),
    class_title: r.class_title,
    class_slug: r.class_slug,
    published_practical_count: num(r.published_practical_count),
  }));

  c.header("Cache-Control", "public, max-age=600");
  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/practicals/ */
practicals.get("/practicals/", async (c) => {
  const sql = getSql(c.env);
  const userId = c.get("userId") ?? null;
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const subjectSlug = c.req.query("subject")?.trim() || null;
  const classSlug = c.req.query("class")?.trim() || null;
  const search = c.req.query("search")?.trim() || null;
  const searchPattern = search ? `%${search}%` : null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_practical p
    JOIN learning_practicalclass pc ON pc.id = p.practical_class_id
    JOIN learning_practicalsubject ps ON ps.id = p.subject_id
    WHERE pc.is_active = true AND pc.is_published = true
      AND ps.is_active = true AND p.is_active = true AND p.is_published = true
      AND (${subjectSlug}::text IS NULL OR ps.slug = ${subjectSlug})
      AND (${classSlug}::text IS NULL OR pc.slug = ${classSlug})
      AND (${searchPattern}::text IS NULL OR p.title ILIKE ${searchPattern} OR p.chapter_topic ILIKE ${searchPattern} OR ps.title ILIKE ${searchPattern})
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT p.id, p.title, p.slug, p.practical_number, p.order, p.chapter_topic,
           p.aim, p.language,
           pc.id AS class_id, pc.title AS class_title, pc.slug AS class_slug,
           ps.id AS subject_id, ps.title AS subject_title, ps.slug AS subject_slug,
           EXISTS(
             SELECT 1 FROM learning_practicalprogress pp
             WHERE pp.practical_id = p.id AND pp.user_id = ${userId} AND pp.completed_at IS NOT NULL
           ) AS is_completed,
           EXISTS(
             SELECT 1 FROM learning_practicalbookmark pb
             WHERE pb.practical_id = p.id AND pb.user_id = ${userId}
           ) AS is_bookmarked
    FROM learning_practical p
    JOIN learning_practicalclass pc ON pc.id = p.practical_class_id
    JOIN learning_practicalsubject ps ON ps.id = p.subject_id
    WHERE pc.is_active = true AND pc.is_published = true
      AND ps.is_active = true AND p.is_active = true AND p.is_published = true
      AND (${subjectSlug}::text IS NULL OR ps.slug = ${subjectSlug})
      AND (${classSlug}::text IS NULL OR pc.slug = ${classSlug})
      AND (${searchPattern}::text IS NULL OR p.title ILIKE ${searchPattern} OR p.chapter_topic ILIKE ${searchPattern} OR ps.title ILIKE ${searchPattern})
    ORDER BY ps.order ASC, p.order ASC, p.practical_number ASC, p.title ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    practical_number: r.practical_number,
    order: num(r.order),
    chapter_topic: r.chapter_topic ?? "",
    aim: r.aim ?? "",
    language: r.language ?? "",
    practical_class: num(r.class_id),
    class_title: r.class_title,
    class_slug: r.class_slug,
    subject: num(r.subject_id),
    subject_title: r.subject_title,
    subject_slug: r.subject_slug,
    is_completed: Boolean(userId && r.is_completed),
    is_bookmarked: Boolean(userId && r.is_bookmarked),
  }));

  if (!userId) c.header("Cache-Control", "public, max-age=600");
  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/practicals/:slug/ */
practicals.get("/practicals/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug");
  const userId = c.get("userId") ?? null;

  const rows = await sql`
    SELECT p.*,
           pc.title AS class_title, pc.slug AS class_slug,
           ps.title AS subject_title, ps.slug AS subject_slug,
           EXISTS(
             SELECT 1 FROM learning_practicalprogress pp
             WHERE pp.practical_id = p.id AND pp.user_id = ${userId} AND pp.completed_at IS NOT NULL
           ) AS is_completed,
           EXISTS(
             SELECT 1 FROM learning_practicalbookmark pb
             WHERE pb.practical_id = p.id AND pb.user_id = ${userId}
           ) AS is_bookmarked
    FROM learning_practical p
    JOIN learning_practicalclass pc ON pc.id = p.practical_class_id
    JOIN learning_practicalsubject ps ON ps.id = p.subject_id
    WHERE p.slug = ${slug}
      AND pc.is_active = true AND pc.is_published = true
      AND ps.is_active = true AND p.is_active = true AND p.is_published = true
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);

  return c.json({
    ...r,
    id: num(r.id),
    class_title: r.class_title,
    class_slug: r.class_slug,
    subject_title: r.subject_title,
    subject_slug: r.subject_slug,
    is_completed: Boolean(userId && r.is_completed),
    is_bookmarked: Boolean(userId && r.is_bookmarked),
  });
});

/** POST & DELETE /api/practicals/:slug/complete/ */
practicals.post("/practicals/:slug/complete/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";

  const pRows = await sql`
    SELECT id, title FROM learning_practical
    WHERE slug = ${slug} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const practical = pRows[0];
  if (!practical) return c.json({ detail: "Not found." }, 404);
  const practicalId = num(practical.id);

  const rows = await sql`
    INSERT INTO learning_practicalprogress (user_id, practical_id, completed_at, updated_at)
    VALUES (${userId}, ${practicalId}, now(), now())
    ON CONFLICT (user_id, practical_id) DO UPDATE SET
      completed_at = COALESCE(learning_practicalprogress.completed_at, now()),
      updated_at = now()
    RETURNING id, practical_id, completed_at, updated_at
  `;
  await sql`
    INSERT INTO learning_learningactivity
      (user_id, activity_type, title, status, practical_id, occurred_at, activity_date)
    VALUES
      (${userId}, 'practical_completed', ${"Completed " + String(practical.title)}, 'completed', ${practicalId}, now(), CURRENT_DATE)
  `.catch(() => undefined);

  const row = rows[0];
  return c.json({
    id: num(row?.id),
    practical: practicalId,
    completed_at: iso(row?.completed_at),
    updated_at: iso(row?.updated_at),
  });
});

practicals.delete("/practicals/:slug/complete/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";

  const pRows = await sql`SELECT id FROM learning_practical WHERE slug = ${slug} LIMIT 1`;
  const practical = pRows[0];
  if (!practical) return c.json({ detail: "Not found." }, 404);
  const practicalId = num(practical.id);

  const rows = await sql`
    UPDATE learning_practicalprogress
    SET completed_at = NULL, updated_at = now()
    WHERE user_id = ${userId} AND practical_id = ${practicalId}
    RETURNING id, practical_id, completed_at, updated_at
  `;
  const row = rows[0];
  return c.json({
    id: num(row?.id),
    practical: practicalId,
    completed_at: null,
    updated_at: iso(row?.updated_at),
  });
});

/** POST & DELETE /api/practicals/:slug/bookmark/ */
practicals.post("/practicals/:slug/bookmark/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";

  const pRows = await sql`
    SELECT id, title FROM learning_practical
    WHERE slug = ${slug} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const practical = pRows[0];
  if (!practical) return c.json({ detail: "Not found." }, 404);
  const practicalId = num(practical.id);

  const existing = await sql`
    SELECT id, created_at FROM learning_practicalbookmark
    WHERE user_id = ${userId} AND practical_id = ${practicalId}
    LIMIT 1
  `;
  if (existing[0]) {
    return c.json({
      id: num(existing[0].id),
      practical: practicalId,
      created_at: iso(existing[0].created_at),
    });
  }

  const rows = await sql`
    INSERT INTO learning_practicalbookmark (user_id, practical_id, created_at)
    VALUES (${userId}, ${practicalId}, now())
    RETURNING id, practical_id, created_at
  `;
  await sql`
    INSERT INTO learning_learningactivity
      (user_id, activity_type, title, status, practical_id, occurred_at, activity_date)
    VALUES
      (${userId}, 'bookmark_created', ${"Bookmarked " + String(practical.title)}, 'saved', ${practicalId}, now(), CURRENT_DATE)
  `.catch(() => undefined);

  return c.json(
    {
      id: num(rows[0]?.id),
      practical: practicalId,
      created_at: iso(rows[0]?.created_at),
    },
    201,
  );
});

practicals.delete("/practicals/:slug/bookmark/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";

  await sql`
    DELETE FROM learning_practicalbookmark pb
    USING learning_practical p
    WHERE pb.practical_id = p.id AND p.slug = ${slug} AND pb.user_id = ${userId}
  `;
  return c.body(null, 204);
});

/** GET /api/practical-progress/ & /api/practical-bookmarks/ */
practicals.get("/practical-progress/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_practicalprogress WHERE user_id = ${userId}
  `;
  const rows = await sql`
    SELECT pp.id, pp.practical_id, pp.completed_at, pp.updated_at,
           p.title AS practical_title, p.slug AS practical_slug
    FROM learning_practicalprogress pp
    JOIN learning_practical p ON p.id = pp.practical_id
    WHERE pp.user_id = ${userId}
    ORDER BY pp.updated_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;
  return c.json(
    paginate(
      c,
      num(countRows[0]?.total),
      rows.map((r: Row) => ({
        id: num(r.id),
        practical: num(r.practical_id),
        practical_title: r.practical_title,
        practical_slug: r.practical_slug,
        completed_at: iso(r.completed_at),
        updated_at: iso(r.updated_at),
      })),
      pageQuery,
    ),
  );
});

practicals.get("/practical-bookmarks/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_practicalbookmark WHERE user_id = ${userId}
  `;
  const rows = await sql`
    SELECT pb.id, pb.practical_id, pb.created_at,
           p.title AS practical_title, p.slug AS practical_slug
    FROM learning_practicalbookmark pb
    JOIN learning_practical p ON p.id = pb.practical_id
    WHERE pb.user_id = ${userId}
    ORDER BY pb.created_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;
  return c.json(
    paginate(
      c,
      num(countRows[0]?.total),
      rows.map((r: Row) => ({
        id: num(r.id),
        practical: num(r.practical_id),
        practical_title: r.practical_title,
        practical_slug: r.practical_slug,
        created_at: iso(r.created_at),
      })),
      pageQuery,
    ),
  );
});

export default practicals;
