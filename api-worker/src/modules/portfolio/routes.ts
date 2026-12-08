import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { parsePage, paginate } from "../../utils/pagination";
import {
  buildMediaUrl,
  deleteR2Object,
  putR2Object,
  validateImageUpload,
} from "../../storage/r2";

type Row = Record<string, any>;

const portfolio = new Hono<AppEnv>();

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "project";
}

async function getOrCreatePortfolio(env: AppEnv["Bindings"], userId: number): Promise<Row> {
  const sql = getSql(env);
  const existing = await sql`
    SELECT * FROM learning_portfolio WHERE user_id = ${userId} LIMIT 1
  `;
  if (existing[0]) return existing[0];
  const created = await sql`
    INSERT INTO learning_portfolio
      (user_id, headline, bio, is_published, theme, created_at, updated_at)
    VALUES
      (${userId}, '', '', false, 'default', now(), now())
    ON CONFLICT (user_id) DO UPDATE SET updated_at = learning_portfolio.updated_at
    RETURNING *
  `;
  return created[0]!;
}

/** GET & PATCH /api/portfolio/me/ */
portfolio.get("/portfolio/me/", requireAuth, async (c) => {
  const userId = Number(c.get("userId"));
  const pf = await getOrCreatePortfolio(c.env, userId);
  return c.json({
    ...pf,
    id: num(pf.id),
    user: num(pf.user_id),
    is_published: Boolean(pf.is_published),
    created_at: iso(pf.created_at),
    updated_at: iso(pf.updated_at),
  });
});

portfolio.patch("/portfolio/me/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  await getOrCreatePortfolio(c.env, userId);
  const data = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const allowed = [
    "headline",
    "bio",
    "theme",
    "github_url",
    "linkedin_url",
    "website_url",
    "is_published",
  ];
  const cols: string[] = [];
  const vals: unknown[] = [userId];
  for (const key of allowed) {
    if (key in data) {
      cols.push(`${key} = $${vals.length + 1}`);
      vals.push(data[key]);
    }
  }
  if (cols.length > 0) {
    await (sql.unsafe as any)(
      `UPDATE learning_portfolio SET ${cols.join(", ")}, updated_at = now() WHERE user_id = $1`,
      vals,
    );
  }
  const updated = await getOrCreatePortfolio(c.env, userId);
  return c.json({
    ...updated,
    id: num(updated.id),
    user: num(updated.user_id),
    is_published: Boolean(updated.is_published),
    created_at: iso(updated.created_at),
    updated_at: iso(updated.updated_at),
  });
});

/** POST /api/portfolio/publish/ & /api/portfolio/unpublish/ */
portfolio.post("/portfolio/publish/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  await getOrCreatePortfolio(c.env, userId);
  const rows = await sql`
    UPDATE learning_portfolio
    SET is_published = true, updated_at = now()
    WHERE user_id = ${userId}
    RETURNING *
  `;
  const pf = rows[0]!;
  return c.json({
    ...pf,
    id: num(pf.id),
    user: num(pf.user_id),
    is_published: true,
    created_at: iso(pf.created_at),
    updated_at: iso(pf.updated_at),
  });
});

portfolio.post("/portfolio/unpublish/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  await getOrCreatePortfolio(c.env, userId);
  const rows = await sql`
    UPDATE learning_portfolio
    SET is_published = false, updated_at = now()
    WHERE user_id = ${userId}
    RETURNING *
  `;
  const pf = rows[0]!;
  return c.json({
    ...pf,
    id: num(pf.id),
    user: num(pf.user_id),
    is_published: false,
    created_at: iso(pf.created_at),
    updated_at: iso(pf.updated_at),
  });
});

/** GET & POST /api/portfolio/projects/ */
portfolio.get("/portfolio/projects/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const category = c.req.query("category")?.trim() || null;
  const visibility = c.req.query("visibility")?.trim() || null;
  const featuredParam = c.req.query("featured");
  const featured =
    featuredParam != null
      ? featuredParam.toLowerCase() === "true" || featuredParam === "1"
      : null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_studentproject
    WHERE user_id = ${userId}
      AND (${category}::text IS NULL OR category = ${category})
      AND (${visibility}::text IS NULL OR visibility = ${visibility})
      AND (${featured}::boolean IS NULL OR featured = ${featured})
  `;
  const rows = await sql`
    SELECT *
    FROM learning_studentproject
    WHERE user_id = ${userId}
      AND (${category}::text IS NULL OR category = ${category})
      AND (${visibility}::text IS NULL OR visibility = ${visibility})
      AND (${featured}::boolean IS NULL OR featured = ${featured})
    ORDER BY display_order ASC, created_at ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const projectIds = rows.map((r: Row) => num(r.id));
  const imageRows = projectIds.length
    ? await sql`
        SELECT id, project_id, image, caption, display_order
        FROM learning_projectimage
        WHERE project_id IN ${sql(projectIds)}
        ORDER BY display_order ASC, id ASC
      `.catch(() => [])
    : [];

  const imagesByProject = new Map<number, Row[]>();
  for (const img of imageRows) {
    const pid = num(img.project_id);
    const arr = imagesByProject.get(pid) ?? [];
    arr.push({
      id: num(img.id),
      image: buildMediaUrl(c.env, img.image),
      caption: img.caption ?? "",
      display_order: num(img.display_order),
    });
    imagesByProject.set(pid, arr);
  }

  const results = rows.map((r: Row) => ({
    ...r,
    id: num(r.id),
    user: num(r.user_id),
    cover_image: buildMediaUrl(c.env, r.cover_image),
    images: imagesByProject.get(num(r.id)) ?? [],
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  }));

  return c.json(paginate(c, num(countRows[0]?.total), results, pageQuery));
});

portfolio.post("/portfolio/projects/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return c.json({ title: ["This field is required."] }, 400);
  }
  const slug =
    typeof body.slug === "string" && body.slug.trim()
      ? slugify(body.slug)
      : `${slugify(title)}-${crypto.randomUUID().slice(0, 6)}`;

  const maxRows = await sql`
    SELECT COALESCE(MAX(display_order), 0)::int AS max_order
    FROM learning_studentproject WHERE user_id = ${userId}
  `;
  const nextOrder = num(maxRows[0]?.max_order) + 1;

  const rows = await sql`
    INSERT INTO learning_studentproject
      (user_id, title, slug, short_description, overview, category, visibility,
       featured, tech_stack, repo_url, live_url, display_order, created_at, updated_at)
    VALUES
      (${userId}, ${title}, ${slug},
       ${String(body.short_description ?? "")},
       ${String(body.overview ?? "")},
       ${String(body.category ?? "web")},
       ${String(body.visibility ?? "public")},
       ${Boolean(body.featured ?? false)},
       ${JSON.stringify(Array.isArray(body.tech_stack) ? body.tech_stack : [])}::jsonb,
       ${String(body.repo_url ?? "")},
       ${String(body.live_url ?? "")},
       ${nextOrder}, now(), now())
    RETURNING *
  `;
  const r = rows[0]!;
  return c.json(
    {
      ...r,
      id: num(r.id),
      user: num(r.user_id),
      images: [],
      created_at: iso(r.created_at),
      updated_at: iso(r.updated_at),
    },
    201,
  );
});

/** POST /api/portfolio/projects/reorder/ */
portfolio.post("/portfolio/projects/reorder/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const body = (await c.req.json().catch(() => ({}))) as {
    items?: Array<{ id: number; display_order: number }>;
  };
  const items = Array.isArray(body.items) ? body.items : [];
  await sql.begin(async (tx) => {
    const q = tx as unknown as typeof sql;
    for (const item of items) {
      await q`
        UPDATE learning_studentproject
        SET display_order = ${num(item.display_order)}, updated_at = now()
        WHERE id = ${num(item.id)} AND user_id = ${userId}
      `;
    }
  });
  const rows = await sql`
    SELECT * FROM learning_studentproject
    WHERE user_id = ${userId}
    ORDER BY display_order ASC, created_at ASC
  `;
  return c.json(rows.map((r: Row) => ({ ...r, id: num(r.id), user: num(r.user_id) })));
});

/** GET, PATCH, DELETE /api/portfolio/projects/:id/ */
portfolio.get("/portfolio/projects/:id/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const id = Number(c.req.param("id"));
  const rows = await sql`
    SELECT * FROM learning_studentproject
    WHERE id = ${id} AND user_id = ${userId}
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json({
    ...r,
    id: num(r.id),
    user: num(r.user_id),
    cover_image: buildMediaUrl(c.env, r.cover_image),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  });
});

portfolio.patch("/portfolio/projects/:id/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const id = Number(c.req.param("id"));
  const data = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const allowed = [
    "title",
    "short_description",
    "overview",
    "category",
    "visibility",
    "featured",
    "repo_url",
    "live_url",
    "display_order",
  ];
  const cols: string[] = [];
  const vals: unknown[] = [id, userId];
  for (const key of allowed) {
    if (key in data) {
      cols.push(`${key} = $${vals.length + 1}`);
      vals.push(data[key]);
    }
  }
  if (cols.length > 0) {
    await (sql.unsafe as any)(
      `UPDATE learning_studentproject SET ${cols.join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`,
      vals,
    );
  }
  const rows = await sql`
    SELECT * FROM learning_studentproject WHERE id = ${id} AND user_id = ${userId} LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json({
    ...r,
    id: num(r.id),
    user: num(r.user_id),
    cover_image: buildMediaUrl(c.env, r.cover_image),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  });
});

portfolio.delete("/portfolio/projects/:id/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const id = Number(c.req.param("id"));
  const rows = await sql`
    DELETE FROM learning_studentproject
    WHERE id = ${id} AND user_id = ${userId}
    RETURNING id
  `;
  if (!rows[0]) return c.json({ detail: "Not found." }, 404);
  return c.body(null, 204);
});

/** POST /api/portfolio/projects/:id/images/ & DELETE /images/:imageId/ */
portfolio.post("/portfolio/projects/:id/images/", requireAuth, async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ detail: "Media storage (R2_BUCKET) is not configured." }, 503);
  }
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const projectId = Number(c.req.param("id"));
  const projRows = await sql`
    SELECT id FROM learning_studentproject WHERE id = ${projectId} AND user_id = ${userId} LIMIT 1
  `;
  if (!projRows[0]) return c.json({ detail: "Not found." }, 404);

  const form = await c.req.formData().catch(() => null);
  const file = (form?.get("image") ?? form?.get("file") ?? null) as unknown as File | null;
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
    return c.json({ image: ["An image file is required."] }, 400);
  }
  const validation = validateImageUpload(file);
  if (!validation.ok) {
    return c.json({ image: [validation.detail] }, 400);
  }

  const key = `portfolio/${userId}/${projectId}/${crypto.randomUUID().replace(/-/g, "")}.${validation.ext}`;
  await putR2Object(c.env, key, await file.arrayBuffer(), validation.contentType);

  const countRows = await sql`
    SELECT count(*)::int AS cnt FROM learning_projectimage WHERE project_id = ${projectId}
  `;
  const caption = typeof form?.get("caption") === "string" ? String(form.get("caption")) : "";
  const rows = await sql`
    INSERT INTO learning_projectimage (project_id, image, caption, display_order, created_at)
    VALUES (${projectId}, ${key}, ${caption}, ${num(countRows[0]?.cnt)}, now())
    RETURNING id, image, caption, display_order
  `;
  const img = rows[0]!;
  return c.json(
    {
      id: num(img.id),
      image: buildMediaUrl(c.env, img.image),
      caption: img.caption ?? "",
      display_order: num(img.display_order),
    },
    201,
  );
});

portfolio.delete("/portfolio/projects/:id/images/:imageId/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const projectId = Number(c.req.param("id"));
  const imageId = Number(c.req.param("imageId"));

  const rows = await sql`
    DELETE FROM learning_projectimage pi
    USING learning_studentproject sp
    WHERE pi.project_id = sp.id
      AND sp.id = ${projectId}
      AND sp.user_id = ${userId}
      AND pi.id = ${imageId}
    RETURNING pi.image
  `;
  const deleted = rows[0];
  if (!deleted) return c.json({ detail: "Not found." }, 404);
  if (deleted.image && c.env.R2_BUCKET) {
    await deleteR2Object(c.env, String(deleted.image)).catch(() => undefined);
  }
  return c.body(null, 204);
});

/** Public portfolio project detail — MUST be registered before /portfolio/:username/ */
portfolio.get("/portfolio/:username/projects/:slug/", async (c) => {
  const sql = getSql(c.env);
  const username = c.req.param("username") ?? "";
  const slug = c.req.param("slug") ?? "";
  const rows = await sql`
    SELECT sp.*, u.username
    FROM learning_studentproject sp
    JOIN auth_user u ON u.id = sp.user_id
    JOIN learning_portfolio pf ON pf.user_id = u.id
    WHERE lower(u.username) = lower(${username})
      AND sp.slug = ${slug}
      AND pf.is_published = true
      AND sp.visibility = 'public'
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Project not found." }, 404);
  return c.json({
    ...r,
    id: num(r.id),
    cover_image: buildMediaUrl(c.env, r.cover_image),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  });
});

/** Public portfolio — registered after all /portfolio/me|publish|unpublish|projects routes */
portfolio.get("/portfolio/:username/", async (c) => {
  const sql = getSql(c.env);
  const username = c.req.param("username") ?? "";
  const rows = await sql`
    SELECT pf.*, u.id AS uid, u.username, u.first_name, u.last_name,
           p.avatar, p.bio AS profile_bio, p.location, p.institution
    FROM auth_user u
    JOIN learning_userprofile p ON p.user_id = u.id
    JOIN learning_portfolio pf ON pf.user_id = u.id
    WHERE lower(u.username) = lower(${username})
      AND pf.is_published = true
    LIMIT 1
  `;
  const pf = rows[0];
  if (!pf) return c.json({ detail: "Portfolio not found." }, 404);

  const projectsRows = await sql`
    SELECT id, title, slug, short_description, category, featured,
           tech_stack, repo_url, live_url, cover_image, display_order
    FROM learning_studentproject
    WHERE user_id = ${num(pf.uid)} AND visibility = 'public'
    ORDER BY display_order ASC, created_at ASC
  `;

  return c.json({
    id: num(pf.id),
    username: pf.username,
    full_name: `${pf.first_name ?? ""} ${pf.last_name ?? ""}`.trim() || pf.username,
    avatar: buildMediaUrl(c.env, pf.avatar) ?? "",
    headline: pf.headline ?? "",
    bio: pf.bio ?? pf.profile_bio ?? "",
    location: pf.location ?? "",
    institution: pf.institution ?? "",
    theme: pf.theme ?? "default",
    github_url: pf.github_url ?? "",
    linkedin_url: pf.linkedin_url ?? "",
    website_url: pf.website_url ?? "",
    projects: projectsRows.map((p: Row) => ({
      ...p,
      id: num(p.id),
      cover_image: buildMediaUrl(c.env, p.cover_image),
    })),
  });
});

export default portfolio;
