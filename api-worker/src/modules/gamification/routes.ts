import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { parsePage, paginate } from "../../utils/pagination";
import { getR2Object } from "../../storage/r2";

type Row = Record<string, any>;

const gamification = new Hono<AppEnv>();

const CATEGORY_PALETTE: Record<string, { bg: string; accent: string; label: string }> = {
  course: { bg: "#0f172a", accent: "#38bdf8", label: "Course Completion" },
  chapter: { bg: "#111827", accent: "#a855f7", label: "Chapter Completion" },
  streak: { bg: "#1c1917", accent: "#f97316", label: "Dedication" },
  exercise: { bg: "#064e3b", accent: "#34d399", label: "Problem Solver" },
  skill: { bg: "#1e1b4b", accent: "#818cf8", label: "Skill" },
  special: { bg: "#31102f", accent: "#f472b6", label: "Distinction" },
  excellence: { bg: "#422006", accent: "#facc15", label: "Excellence Award" },
  project: { bg: "#083344", accent: "#22d3ee", label: "Project Builder" },
};

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function levelLabel(xpBonus: number): string {
  if (xpBonus >= 400) return "Distinction";
  if (xpBonus >= 200) return "Advanced";
  if (xpBonus >= 50) return "Intermediate";
  return "Foundational";
}

function paletteFor(category: string): { bg: string; accent: string; label: string } {
  return (
    CATEGORY_PALETTE[category] ?? {
      bg: "#31102f",
      accent: "#f472b6",
      label: "Distinction",
    }
  );
}

export function serializeAchievement(row: Row): Record<string, unknown> {
  const category = String(row.category ?? "special");
  const difficulty = String(row.difficulty ?? "beginner");
  return {
    id: num(row.id),
    slug: row.slug,
    title: row.title,
    description: row.description ?? "",
    icon: row.icon ?? "",
    category,
    category_label: paletteFor(category).label,
    difficulty,
    difficulty_label: difficulty.charAt(0).toUpperCase() + difficulty.slice(1),
    how_to_earn: row.how_to_earn ?? "",
    xp_bonus: num(row.xp_bonus),
    earned: false,
    earned_at: null,
    level_label: levelLabel(num(row.xp_bonus)),
    progress: null,
  };
}

function badgeVerificationUrl(env: AppEnv["Bindings"], publicOrCredId: string): string {
  const base = (env.SITE_URL ?? env.FRONTEND_URL ?? "https://codeyaar.tech").replace(/\/+$/, "");
  return `${base}/verify/badge/${encodeURIComponent(publicOrCredId)}`;
}

function renderBadgeSvg(badge: Row): string {
  const palette = paletteFor(String(badge.category ?? "special"));
  const title = escapeXml(String(badge.title ?? "Achievement"));
  const recipient = escapeXml(
    `${badge.first_name ?? ""} ${badge.last_name ?? ""}`.trim() || String(badge.username ?? ""),
  );
  const credentialId = escapeXml(String(badge.credential_id ?? badge.public_id ?? ""));
  const issued = badge.earned_at ? new Date(badge.earned_at).toISOString().slice(0, 10) : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">
  <rect width="600" height="400" rx="24" fill="${palette.bg}" />
  <rect x="16" y="16" width="568" height="368" rx="18" fill="none" stroke="${palette.accent}" stroke-width="2" stroke-opacity="0.5" />
  <text x="40" y="64" fill="${palette.accent}" font-family="system-ui, sans-serif" font-size="14" font-weight="700" letter-spacing="2">CODE YAAR ACADEMY</text>
  <text x="40" y="128" fill="#ffffff" font-family="system-ui, sans-serif" font-size="28" font-weight="700">${title}</text>
  <text x="40" y="170" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="16">${escapeXml(palette.label)} · ${escapeXml(levelLabel(num(badge.xp_bonus)))}</text>
  <text x="40" y="245" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="13">AWARDED TO</text>
  <text x="40" y="275" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="22" font-weight="600">${recipient}</text>
  <text x="40" y="348" fill="#94a3b8" font-family="monospace" font-size="13">ID: ${credentialId}</text>
  <text x="560" y="348" text-anchor="end" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="13">${escapeXml(issued)}</text>
</svg>`;
}

async function resolveBadge(c: { env: AppEnv["Bindings"] }, identifier: string): Promise<Row | null> {
  if (!identifier) return null;
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT ua.id, ua.user_id, ua.achievement_id, ua.public_id, ua.credential_id,
           ua.status, ua.earned_at,
           a.slug, a.title, a.description, a.category, a.xp_bonus, a.icon,
           u.username, u.first_name, u.last_name
    FROM learning_userachievement ua
    JOIN learning_achievement a ON a.id = ua.achievement_id
    JOIN auth_user u ON u.id = ua.user_id
    WHERE ua.public_id = ${identifier} OR lower(ua.credential_id) = lower(${identifier})
    LIMIT 1
  `;
  return rows[0] ?? null;
}

/** GET /api/achievements/ — list active achievements. */
gamification.get("/achievements/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_achievement WHERE is_active = true
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT id, slug, title, description, icon, category, difficulty,
           xp_bonus, condition_type, condition_value, how_to_earn
    FROM learning_achievement
    WHERE is_active = true
    ORDER BY title ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => serializeAchievement(r));

  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/achievements/:slug/ — single achievement by slug. */
gamification.get("/achievements/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug");
  const rows = await sql`
    SELECT id, slug, title, description, icon, category, difficulty,
           xp_bonus, condition_type, condition_value, how_to_earn
    FROM learning_achievement
    WHERE slug = ${slug} AND is_active = true
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);
  return c.json(serializeAchievement(r));
});

/** GET /api/my-achievements/ — earned achievements for the signed-in user. */
gamification.get("/my-achievements/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_userachievement WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT ua.id, ua.public_id, ua.credential_id, ua.status, ua.earned_at,
           a.id AS achievement_id, a.slug, a.title, a.description, a.icon,
           a.category, a.xp_bonus
    FROM learning_userachievement ua
    JOIN learning_achievement a ON a.id = ua.achievement_id
    WHERE ua.user_id = ${userId}
    ORDER BY ua.earned_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => {
    const idForUrl = String(r.credential_id || r.public_id || "");
    return {
      id: num(r.id),
      public_id: r.public_id,
      credential_id: r.credential_id,
      status: r.status,
      earned_at: iso(r.earned_at),
      verification_url: idForUrl ? badgeVerificationUrl(c.env, idForUrl) : null,
      achievement: {
        id: num(r.achievement_id),
        slug: r.slug,
        title: r.title,
        description: r.description ?? "",
        icon: r.icon ?? "",
        category: r.category,
        xp_bonus: num(r.xp_bonus),
      },
    };
  });

  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/badges/verify/:identifier/ — public badge verification. */
gamification.get("/badges/verify/:identifier/", async (c) => {
  const identifier = c.req.param("identifier") ?? "";
  const badge = await resolveBadge(c, identifier);
  if (!badge) {
    return c.json(
      {
        valid: false,
        found: false,
        kind: "badge",
        detail: "No badge matches this identifier.",
      },
      404,
    );
  }
  const palette = paletteFor(String(badge.category ?? "special"));
  const recipientName =
    `${badge.first_name ?? ""} ${badge.last_name ?? ""}`.trim() || String(badge.username ?? "");
  const isRevoked = badge.status === "revoked";
  const isValid = !isRevoked;
  const idForUrl = String(badge.credential_id || badge.public_id || "");

  return c.json({
    valid: isValid,
    found: true,
    kind: "badge",
    public_id: badge.public_id,
    credential_id: badge.credential_id,
    recipient_name: recipientName,
    title: badge.title,
    description: badge.description ?? "",
    category: badge.category,
    category_label: palette.label,
    level_label: levelLabel(num(badge.xp_bonus)),
    skill_name: badge.title,
    issued_at: iso(badge.earned_at),
    issuer: "Code Yaar Academy",
    status: badge.status,
    revoked: isRevoked,
    verification_url: badgeVerificationUrl(c.env, idForUrl),
  });
});

/** GET /api/badges/:identifier/download/ — owner/staff badge download (SVG or R2-cached PNG). */
gamification.get("/badges/:identifier/download/", requireAuth, async (c) => {
  const identifier = c.req.param("identifier") ?? "";
  const badge = await resolveBadge(c, identifier);
  if (!badge) return c.json({ detail: "Not found." }, 404);

  const userId = Number(c.get("userId"));
  const role = c.get("role");
  if (num(badge.user_id) !== userId && role !== "admin" && !c.get("isSuperuser")) {
    return c.json({ detail: "Not allowed." }, 403);
  }

  const fmt = (c.req.query("format") ?? "svg").toLowerCase();
  const cred = String(badge.credential_id || badge.public_id || "badge");
  if (fmt === "png" && c.env.R2_BUCKET) {
    const cached = await getR2Object(c.env, `badges/${cred}.png`).catch(() => null);
    if (cached) {
      return new Response(cached.body, {
        headers: {
          "Content-Type": "image/png",
          "Content-Disposition": `attachment; filename="code-yaar-${cred}.png"`,
        },
      });
    }
  }

  const svg = renderBadgeSvg(badge);
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="code-yaar-${cred}.svg"`,
    },
  });
});

/** GET /api/badges/verify/:identifier/image.png & share.png — public badge graphic (R2 PNG or SVG fallback). */
gamification.get("/badges/verify/:identifier/image.png", async (c) => {
  const badge = await resolveBadge(c, c.req.param("identifier"));
  if (!badge || badge.status === "revoked") return c.json({ detail: "Not found." }, 404);

  const cred = String(badge.credential_id || badge.public_id || "");
  if (c.env.R2_BUCKET && cred) {
    const cached = await getR2Object(c.env, `badges/${cred}.png`).catch(() => null);
    if (cached) {
      return new Response(cached.body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
  }
  return new Response(renderBadgeSvg(badge), {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

gamification.get("/badges/verify/:identifier/share.png", async (c) => {
  const badge = await resolveBadge(c, c.req.param("identifier"));
  if (!badge || badge.status === "revoked") return c.json({ detail: "Not found." }, 404);

  const preset = (c.req.query("preset") ?? "square").toLowerCase() === "wide" ? "wide" : "square";
  const cred = String(badge.credential_id || badge.public_id || "");
  if (c.env.R2_BUCKET && cred) {
    const cached = await getR2Object(c.env, `badges/${cred}-share-${preset}.png`).catch(() => null);
    if (cached) {
      return new Response(cached.body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
  }
  return new Response(renderBadgeSvg(badge), {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

/** GET /api/certifications/ & /api/my-certifications/ */
gamification.get("/certifications/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_certification WHERE is_active = true
  `;
  const total = num(countRows[0]?.total);
  const rows = await sql`
    SELECT id, title, slug, description, track_id, is_active
    FROM learning_certification
    WHERE is_active = true
    ORDER BY id ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;
  return c.json(
    paginate(
      c,
      total,
      rows.map((r: Row) => ({
        id: num(r.id),
        title: r.title,
        slug: r.slug,
        description: r.description ?? "",
        track: r.track_id != null ? num(r.track_id) : null,
        is_active: Boolean(r.is_active),
      })),
      pageQuery,
    ),
  );
});

gamification.get("/my-certifications/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_usercertification WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);
  const rows = await sql`
    SELECT uc.id, uc.certification_id, uc.earned_at, uc.certificate_code,
           cert.title, cert.slug
    FROM learning_usercertification uc
    JOIN learning_certification cert ON cert.id = uc.certification_id
    WHERE uc.user_id = ${userId}
    ORDER BY uc.earned_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;
  return c.json(
    paginate(
      c,
      total,
      rows.map((r: Row) => ({
        id: num(r.id),
        certification: num(r.certification_id),
        certification_title: r.title,
        certification_slug: r.slug,
        certificate_code: r.certificate_code ?? "",
        earned_at: iso(r.earned_at),
      })),
      pageQuery,
    ),
  );
});

/** GET /api/skills/ & /api/my-skills/ */
gamification.get("/skills/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`SELECT count(*)::int AS total FROM learning_skill`;
  const total = num(countRows[0]?.total);
  const rows = await sql`
    SELECT id, name, slug, category
    FROM learning_skill
    ORDER BY name ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;
  return c.json(
    paginate(
      c,
      total,
      rows.map((r: Row) => ({
        id: num(r.id),
        name: r.name,
        slug: r.slug,
        category: r.category ?? "",
      })),
      pageQuery,
    ),
  );
});

gamification.get("/my-skills/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_userskill WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);
  const rows = await sql`
    SELECT us.id, us.skill_id, us.proficiency, s.name, s.slug, s.category
    FROM learning_userskill us
    JOIN learning_skill s ON s.id = us.skill_id
    WHERE us.user_id = ${userId}
    ORDER BY s.name ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;
  return c.json(
    paginate(
      c,
      total,
      rows.map((r: Row) => ({
        id: num(r.id),
        skill: num(r.skill_id),
        skill_name: r.name,
        skill_slug: r.slug,
        category: r.category ?? "",
        proficiency: r.proficiency ?? "beginner",
      })),
      pageQuery,
    ),
  );
});

/** GET /api/leaderboard/ — global leaderboard ranked by XP, matching Django's leaderboard_view. */
gamification.get("/leaderboard/", async (c) => {
  const sql = getSql(c.env);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? "50") || 50, 1), 200);
  const offset = Math.max(Number(c.req.query("offset") ?? "0") || 0, 0);

  const [countRows, pageRows, completedRows, solvedRows] = await Promise.all([
    sql`SELECT count(*)::int AS total FROM learning_userprofile`,
    sql`
      SELECT p.user_id, u.username, p.xp_points, p.level, p.streak_days
      FROM learning_userprofile p
      JOIN auth_user u ON u.id = p.user_id
      ORDER BY p.xp_points DESC, p.id ASC
      LIMIT ${limit} OFFSET ${offset}
    `,
    sql`
      SELECT user_id, count(*)::int AS n
      FROM learning_enrollment
      WHERE status = 'completed'
      GROUP BY user_id
    `,
    sql`
      SELECT user_id, count(DISTINCT exercise_id)::int AS n
      FROM learning_exerciseattempt
      WHERE status = 'correct'
      GROUP BY user_id
    `,
  ]);

  const completedMap = new Map<number, number>();
  for (const r of completedRows) completedMap.set(num(r.user_id), num(r.n));
  const solvedMap = new Map<number, number>();
  for (const r of solvedRows) solvedMap.set(num(r.user_id), num(r.n));

  const entries = pageRows.map((r: Row, idx: number) => {
    const uid = num(r.user_id);
    return {
      rank: offset + idx + 1,
      user_id: uid,
      username: r.username,
      xp_points: num(r.xp_points),
      level: num(r.level),
      streak_days: num(r.streak_days),
      courses_completed: completedMap.get(uid) ?? 0,
      challenges_solved: solvedMap.get(uid) ?? 0,
    };
  });

  c.header("Cache-Control", "public, max-age=45");
  return c.json({
    total: num(countRows[0]?.total),
    limit,
    offset,
    entries,
  });
});

export default gamification;
