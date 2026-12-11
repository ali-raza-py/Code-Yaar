import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { parsePage, paginate } from "../../utils/pagination";
import { buildMediaUrl } from "../../storage/r2";
import { runChallengeTestCases, type SandboxTestCase } from "../sandbox/client";

type Row = Record<string, any>;

const projects = new Hono<AppEnv>();

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/** GET /api/projects/ */
projects.get("/projects/", async (c) => {
  const sql = getSql(c.env);
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const trackSlug = c.req.query("track")?.trim() || null;
  const difficulty = c.req.query("difficulty")?.trim() || null;
  const search = c.req.query("search")?.trim() || null;
  const searchPattern = search ? `%${search}%` : null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_project p
    LEFT JOIN learning_careertrack t ON t.id = p.track_id
    WHERE p.is_active = true
      AND (${trackSlug}::text IS NULL OR t.slug = ${trackSlug})
      AND (${difficulty}::text IS NULL OR p.difficulty = ${difficulty})
      AND (${searchPattern}::text IS NULL OR p.title ILIKE ${searchPattern} OR p.description ILIKE ${searchPattern})
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT p.*, t.slug AS track_slug, t.title AS track_title
    FROM learning_project p
    LEFT JOIN learning_careertrack t ON t.id = p.track_id
    WHERE p.is_active = true
      AND (${trackSlug}::text IS NULL OR t.slug = ${trackSlug})
      AND (${difficulty}::text IS NULL OR p.difficulty = ${difficulty})
      AND (${searchPattern}::text IS NULL OR p.title ILIKE ${searchPattern} OR p.description ILIKE ${searchPattern})
    ORDER BY p.title ASC, p.id ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    difficulty: r.difficulty ?? "beginner",
    estimated_hours: num(r.estimated_hours),
    xp_reward: num(r.xp_reward),
    thumbnail: buildMediaUrl(c.env, r.thumbnail),
    track: r.track_id != null ? num(r.track_id) : null,
    track_slug: r.track_slug ?? null,
    track_title: r.track_title ?? null,
  }));

  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/projects/:slug/ */
projects.get("/projects/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug");
  const rows = await sql`
    SELECT p.*, t.slug AS track_slug, t.title AS track_title
    FROM learning_project p
    LEFT JOIN learning_careertrack t ON t.id = p.track_id
    WHERE p.slug = ${slug} AND p.is_active = true
    LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);

  const milestones = await sql`
    SELECT id, title, description, order, xp_reward
    FROM learning_projectmilestone
    WHERE project_id = ${num(r.id)}
    ORDER BY "order" ASC, id ASC
  `.catch(() => []);

  return c.json({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    difficulty: r.difficulty ?? "beginner",
    estimated_hours: num(r.estimated_hours),
    xp_reward: num(r.xp_reward),
    thumbnail: buildMediaUrl(c.env, r.thumbnail),
    track: r.track_id != null ? num(r.track_id) : null,
    track_slug: r.track_slug ?? null,
    track_title: r.track_title ?? null,
    milestones: milestones.map((m: Row) => ({
      id: num(m.id),
      title: m.title,
      description: m.description ?? "",
      order: num(m.order),
      xp_reward: num(m.xp_reward),
    })),
  });
});

/** GET /api/challenges/ */
projects.get("/challenges/", async (c) => {
  const sql = getSql(c.env);
  const userId = c.get("userId") ?? null;
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;
  const topic = c.req.query("topic")?.trim() || null;
  const difficulty = c.req.query("difficulty")?.trim() || null;
  const search = c.req.query("search")?.trim() || null;
  const searchPattern = search ? `%${search}%` : null;

  const countRows = await sql`
    SELECT count(*)::int AS total
    FROM learning_challenge ch
    WHERE ch.is_active = true
      AND (${topic}::text IS NULL OR ch.topic ILIKE ${"%" + topic + "%"})
      AND (${difficulty}::text IS NULL OR ch.difficulty = ${difficulty})
      AND (${searchPattern}::text IS NULL OR ch.title ILIKE ${searchPattern} OR ch.description ILIKE ${searchPattern} OR ch.topic ILIKE ${searchPattern})
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT ch.*,
           COALESCE((
             SELECT count(DISTINCT cs.id)::int FROM learning_challengesubmission cs
             WHERE cs.challenge_id = ch.id AND cs.user_id = ${userId} AND cs.status = 'correct'
           ), 0) AS solved_count,
           COALESCE((
             SELECT count(*)::int FROM learning_challengesubmission cs
             WHERE cs.challenge_id = ch.id AND cs.user_id = ${userId}
           ), 0) AS attempt_count
    FROM learning_challenge ch
    WHERE ch.is_active = true
      AND (${topic}::text IS NULL OR ch.topic ILIKE ${"%" + topic + "%"})
      AND (${difficulty}::text IS NULL OR ch.difficulty = ${difficulty})
      AND (${searchPattern}::text IS NULL OR ch.title ILIKE ${searchPattern} OR ch.description ILIKE ${searchPattern} OR ch.topic ILIKE ${searchPattern})
    ORDER BY ch.topic ASC, ch.difficulty ASC, ch.title ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    topic: r.topic ?? "",
    difficulty: r.difficulty ?? "easy",
    estimated_minutes: num(r.estimated_minutes),
    xp_reward: num(r.xp_reward),
    solved: Boolean(userId && num(r.solved_count) > 0),
    attempted: Boolean(userId && num(r.attempt_count) > 0),
  }));

  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/challenges/:slug/ */
projects.get("/challenges/:slug/", async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug");
  const rows = await sql`
    SELECT * FROM learning_challenge WHERE slug = ${slug} AND is_active = true LIMIT 1
  `;
  const r = rows[0];
  if (!r) return c.json({ detail: "Not found." }, 404);

  return c.json({
    id: num(r.id),
    title: r.title,
    slug: r.slug,
    description: r.description ?? "",
    topic: r.topic ?? "",
    difficulty: r.difficulty ?? "easy",
    estimated_minutes: num(r.estimated_minutes),
    xp_reward: num(r.xp_reward),
    starter_code: r.starter_code ?? "",
    sample_tests: Array.isArray(r.sample_tests) ? r.sample_tests : [],
    hints: Array.isArray(r.hints) ? r.hints : [],
    created_at: iso(r.created_at),
  });
});

/** POST /api/challenges/:slug/run/ */
projects.post("/challenges/:slug/run/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const slug = c.req.param("slug") ?? "";
  const body = await c.req.json().catch(() => ({}));
  const language = typeof body.language === "string" ? body.language : "python";
  const code = typeof body.code === "string" ? body.code : "";

  const rows = await sql`
    SELECT id, starter_code, sample_tests, hidden_tests
    FROM learning_challenge
    WHERE slug = ${slug} AND is_active = true
    LIMIT 1
  `;
  const ch = rows[0];
  if (!ch) return c.json({ detail: "Not found." }, 404);

  const source = code.trim() ? code : String(ch.starter_code ?? "");
  if (!source.trim()) {
    return c.json({
      status: "error",
      output: "",
      error: "No code to run.",
      test_results: [],
      runtime_ms: 0,
    });
  }

  const tests = (
    Array.isArray(ch.sample_tests) && ch.sample_tests.length > 0
      ? ch.sample_tests
      : Array.isArray(ch.hidden_tests)
        ? ch.hidden_tests
        : []
  ) as SandboxTestCase[];

  const testResults = await runChallengeTestCases(c.env, source, language, tests);
  const passed = testResults.filter((t) => t.status === "passed").length;

  return c.json({
    status: "success",
    output: "",
    error: "",
    test_results: testResults,
    summary: testResults.length
      ? `${passed}/${testResults.length} sample tests passed`
      : "No sample tests defined.",
  });
});

/** POST /api/challenges/:slug/submit/ */
projects.post("/challenges/:slug/submit/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";
  const body = await c.req.json().catch(() => ({}));
  const language = typeof body.language === "string" ? body.language : "python";
  const code = typeof body.code === "string" ? body.code : "";

  if (!code.trim()) {
    return c.json({ detail: "Code is required." }, 400);
  }

  const rows = await sql`
    SELECT id, title, xp_reward, sample_tests, hidden_tests
    FROM learning_challenge
    WHERE slug = ${slug} AND is_active = true
    LIMIT 1
  `;
  const ch = rows[0];
  if (!ch) return c.json({ detail: "Not found." }, 404);
  const challengeId = num(ch.id);

  const allTests = [
    ...(Array.isArray(ch.sample_tests) ? ch.sample_tests : []),
    ...(Array.isArray(ch.hidden_tests) ? ch.hidden_tests : []),
  ] as SandboxTestCase[];

  const testResults = await runChallengeTestCases(c.env, code, language, allTests);
  const allPassed =
    testResults.length > 0 && testResults.every((t) => t.status === "passed");
  const statusVal = allPassed ? "correct" : "incorrect";

  const xpResult = await sql.begin(async (tx) => {
    const q = tx as unknown as typeof sql;
    const prevCorrect = await q`
      SELECT 1 FROM learning_challengesubmission
      WHERE user_id = ${userId} AND challenge_id = ${challengeId} AND status = 'correct'
      LIMIT 1
    `;
    const alreadySolved = prevCorrect.length > 0;
    const xpAwarded = allPassed && !alreadySolved ? num(ch.xp_reward) : 0;

    const inserted = await q`
      INSERT INTO learning_challengesubmission
        (user_id, challenge_id, submitted_code, language, status, xp_awarded, created_at)
      VALUES
        (${userId}, ${challengeId}, ${code}, ${language}, ${statusVal}, ${xpAwarded}, now())
      RETURNING id, created_at
    `;

    if (xpAwarded > 0) {
      await q`
        INSERT INTO learning_xptransaction (user_id, amount, source_type, source_id, description, created_at)
        VALUES (${userId}, ${xpAwarded}, 'challenge', ${challengeId}, ${"Solved " + String(ch.title)}, now())
      `;
      await q`
        UPDATE learning_userprofile
        SET xp_points = xp_points + ${xpAwarded}, updated_at = now()
        WHERE user_id = ${userId}
      `;
      await q`
        INSERT INTO learning_learningactivity
          (user_id, activity_type, title, status, occurred_at, activity_date)
        VALUES
          (${userId}, 'challenge_solved', ${"Solved " + String(ch.title)}, 'completed', now(), CURRENT_DATE)
      `.catch(() => undefined);
    }

    return {
      submissionId: num(inserted[0]?.id),
      xpAwarded,
      createdAt: iso(inserted[0]?.created_at),
    };
  });

  return c.json({
    id: xpResult.submissionId,
    status: statusVal,
    passed: allPassed,
    xp_awarded: xpResult.xpAwarded,
    test_results: testResults,
    created_at: xpResult.createdAt,
  });
});

export default projects;
