import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../types";
import { getSql, type Sql } from "../../database/client";
import { parsePage, paginate } from "../../utils/pagination";
import { requireAuth } from "../../middleware/auth";
import { executeInSandbox, runChallengeTestCases } from "../sandbox/client";

/**
 * Learner-facing catalogue: career tracks, courses, chapters and lessons.
 *
 * Mirrors the read-only Django viewsets (`CareerTrackViewSet`,
 * `CourseViewSet`, `ChapterViewSet`, `LessonViewSet`) and keeps the DRF
 * pagination envelope. Only learner-visible content is served: tracks and
 * courses must be `is_active` + `is_published`, chapters/lessons `is_active`.
 */

type Row = Record<string, any>;

const courses = new Hono<AppEnv>();

const CATEGORY_LABELS: Record<string, string> = {
  school_board: "School & Board Education",
  programming: "Programming",
  web: "Web Development",
  ai: "Artificial Intelligence",
  other: "Other",
};

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(150)
  .transform((value) => value.toLowerCase());

const catalogueQuery = z.object({
  category: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
  ordering: z.string().trim().min(1).optional(),
  track: z.string().trim().min(1).optional(),
  difficulty: z.string().trim().min(1).optional(),
  language: z.string().trim().min(1).optional(),
});

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Python's round() uses banker's rounding; percentages must match Django. */
function pyRound(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/** Stored ImageField values are media-relative or legacy absolute URLs. */
function mediaUrl(env: AppEnv["Bindings"], value: unknown): string | null {
  if (!value) return null;
  const text = String(value);
  if (text.startsWith("http://") || text.startsWith("https://")) return text;
  const path = text.startsWith("/") ? text : `/${text}`;
  const base = (env.BACKEND_URL ?? "").replace(/\/+$/, "");
  return `${base}${path}`;
}

function categoryLabel(value: unknown): string {
  const key = String(value ?? "");
  return CATEGORY_LABELS[key] ?? key;
}

function bind(params: any[], value: unknown): string {
  params.push(value);
  return `$${params.length}`;
}

/** Escape LIKE wildcards the way Django's `icontains` lookup does. */
function containsPattern(value: string): string {
  return `%${value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")}%`;
}

function orderClause(
  raw: string | undefined,
  allowed: Record<string, string>,
  fallback: string,
): string {
  if (!raw) return fallback;
  const parts: string[] = [];
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const desc = trimmed.startsWith("-");
    const key = desc ? trimmed.slice(1) : trimmed;
    const column = allowed[key];
    if (column) parts.push(`${column}${desc ? " DESC" : " ASC"}`);
  }
  return parts.length > 0 ? parts.join(", ") : fallback;
}

interface TextbookReference {
  source_type: string;
  verification_status: string;
  board: string;
  class: string;
  unit: string;
  topic: string;
  pages: string;
  label: string;
}

function textbookReference(row: Row): TextbookReference | null {
  if (!row.source_type) return null;
  const unit = String(row.textbook_unit ?? "");
  const topic = String(row.textbook_topic ?? "");
  const pages = String(row.textbook_pages ?? "");
  const parts = [unit, topic].filter(Boolean);
  let label = "";
  if (parts.length > 0) {
    label = parts.join(" > ");
    if (pages) label += ` (p. ${pages})`;
  }
  return {
    source_type: String(row.source_type),
    verification_status: String(row.verification_status ?? ""),
    board: String(row.textbook_board ?? ""),
    class: String(row.textbook_class ?? ""),
    unit,
    topic,
    pages,
    label,
  };
}

function estimatedHours(row: Row): number {
  const manual = num(row.manual_estimated_hours);
  if (manual > 0) return manual;
  return Math.max(1, pyRound(num(row.lesson_minutes) / 60));
}

// ─── Batched lookups (mirroring learning/batching.py) ──────────────────────

async function loadProgressMap(sql: Sql, userId: number | null): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (!userId) return map;
  const rows = await sql`
    SELECT lesson_id, status
    FROM learning_lessonprogress
    WHERE user_id = ${userId}
  `;
  for (const row of rows) {
    const lessonId = num(row.lesson_id);
    const status = String(row.status);
    // Prefer the strongest state seen for a lesson, like the Django batcher.
    if (status === "completed" || status === "mastered" || !map.has(lessonId)) {
      map.set(lessonId, status);
    }
  }
  return map;
}

async function loadExerciseCounts(sql: Sql, courseId?: number): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const rows = courseId
    ? await sql`
        SELECT e.lesson_id, count(*)::int AS n
        FROM learning_exercise e
        JOIN learning_lesson l ON l.id = e.lesson_id
        JOIN learning_chapter ch ON ch.id = l.chapter_id
        WHERE ch.course_id = ${courseId}
          AND ch.is_active = true
          AND l.is_active = true
          AND e.is_active = true
        GROUP BY e.lesson_id
      `
    : await sql`
        SELECT lesson_id, count(*)::int AS n
        FROM learning_exercise
        WHERE is_active = true
        GROUP BY lesson_id
      `;
  for (const row of rows) map.set(num(row.lesson_id), num(row.n));
  return map;
}

async function loadFinalAssessmentChapterIds(sql: Sql, courseId?: number): Promise<Set<number>> {
  const rows = courseId
    ? await sql`
        SELECT DISTINCT l.chapter_id
        FROM learning_exercise e
        JOIN learning_lesson l ON l.id = e.lesson_id
        JOIN learning_chapter ch ON ch.id = l.chapter_id
        WHERE ch.course_id = ${courseId}
          AND e.is_final_assessment = true
          AND e.is_active = true
          AND l.is_active = true
          AND ch.is_active = true
      `
    : await sql`
        SELECT DISTINCT l.chapter_id
        FROM learning_exercise e
        JOIN learning_lesson l ON l.id = e.lesson_id
        WHERE e.is_final_assessment = true
          AND e.is_active = true
          AND l.is_active = true
      `;
  return new Set(rows.map((row) => num(row.chapter_id)));
}

async function loadExercisesForCourse(sql: Sql, courseId: number): Promise<Map<number, Row[]>> {
  const rows = await sql`
    SELECT e.id, e.title, e.slug, e.exercise_type, e.difficulty, e.language,
           e.xp_reward, e."order", e.lesson_id,
           e.source_type, e.verification_status, e.textbook_board,
           e.textbook_class, e.textbook_unit, e.textbook_topic, e.textbook_pages,
           (SELECT count(*) FROM learning_hint h WHERE h.exercise_id = e.id)::int AS hint_count
    FROM learning_exercise e
    JOIN learning_lesson l ON l.id = e.lesson_id
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    WHERE ch.course_id = ${courseId}
      AND l.is_active = true
      AND e.is_active = true
    ORDER BY e.lesson_id, e."order"
  `;
  const map = new Map<number, Row[]>();
  for (const row of rows) {
    const lessonId = num(row.lesson_id);
    const bucket = map.get(lessonId);
    if (bucket) bucket.push(row);
    else map.set(lessonId, [row]);
  }
  return map;
}

const LESSON_COLUMNS = `
  l.id, l.title, l.slug, l.content_type, l.learning_objective, l.content_body,
  l.video_url, l.video_duration_seconds, l."order", l.duration_minutes,
  l.xp_reward, l.is_free_preview,
  ch.id AS chapter_id, ch.title AS chapter_title, ch.slug AS chapter_slug,
  ch."order" AS chapter_order,
  c.id AS course_id, c.title AS course_title, c.slug AS course_slug,
  l.source_type, l.verification_status, l.textbook_board, l.textbook_class,
  l.textbook_unit, l.textbook_topic, l.textbook_pages
`;

const LESSON_FROM = `
  FROM learning_lesson l
  JOIN learning_chapter ch ON ch.id = l.chapter_id
  JOIN learning_course c ON c.id = ch.course_id
`;

/** Active lessons of a course, in content order (chapter order, lesson order). */
async function loadCourseLessons(sql: Sql, courseId: number): Promise<Row[]> {
  return sql`
    SELECT ${sql.unsafe(LESSON_COLUMNS)}
    ${sql.unsafe(LESSON_FROM)}
    WHERE ch.course_id = ${courseId}
      AND ch.is_active = true
      AND l.is_active = true
    ORDER BY ch."order", l."order"
  `;
}

/** Lightweight course outline: no lesson bodies, media URLs or textbook metadata. */
async function loadCourseOutlineLessons(sql: Sql, courseId: number): Promise<Row[]> {
  return sql`
    SELECT l.id, l.title, l.slug, l.content_type, l."order",
           l.duration_minutes, l.xp_reward, l.chapter_id
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    WHERE ch.course_id = ${courseId}
      AND ch.is_active = true
      AND l.is_active = true
    ORDER BY ch."order", l."order"
  `;
}

export function exerciseList(row: Row): Row {
  return {
    id: num(row.id),
    title: row.title,
    slug: row.slug,
    exercise_type: row.exercise_type,
    difficulty: row.difficulty,
    language: row.language,
    xp_reward: num(row.xp_reward),
    order: num(row.order),
    hint_count: num(row.hint_count),
    textbook_reference: textbookReference(row),
  };
}

function lessonList(
  row: Row,
  exerciseCounts: Map<number, number>,
  progress: Map<number, string>,
): Row {
  const id = num(row.id);
  return {
    id,
    title: row.title,
    slug: row.slug,
    content_type: row.content_type,
    order: num(row.order),
    duration_minutes: num(row.duration_minutes),
    xp_reward: num(row.xp_reward),
    exercise_count: exerciseCounts.get(id) ?? 0,
    progress_status: progress.get(id) ?? "not_started",
  };
}

export function adjacentLessons(siblings: Row[], lessonId: number): {
  previous: Row | null;
  next: Row | null;
} {
  const index = siblings.findIndex((lesson) => num(lesson.id) === lessonId);
  return {
    previous: index > 0 ? siblings[index - 1] ?? null : null,
    next: index >= 0 && index < siblings.length - 1 ? siblings[index + 1] ?? null : null,
  };
}

export function serializeExerciseDetail(row: Row, hints: Row[]): Row {
  return {
    id: num(row.id),
    title: row.title,
    slug: row.slug,
    exercise_type: row.exercise_type,
    difficulty: row.difficulty,
    language: row.language,
    lesson_title: row.lesson_title,
    chapter_title: row.chapter_title,
    instructions: row.instructions ?? "",
    context: row.context ?? "",
    constraints: row.constraints ?? "",
    expected_behavior: row.expected_behavior ?? "",
    starter_code: row.starter_code ?? "",
    expected_output: row.exercise_type === "output_prediction" ? "" : row.expected_output ?? "",
    choices: asJsonArray(row.choices).map((choice) => ({
      id: choice.id,
      text: choice.text,
    })),
    xp_reward: num(row.xp_reward),
    max_attempts: num(row.max_attempts),
    order: num(row.order),
    hints: hints.map((hint) => ({
      id: num(hint.id),
      content: hint.content ?? "",
      order: num(hint.order),
      reveals_solution: Boolean(hint.reveals_solution),
      xp_penalty: num(hint.xp_penalty),
    })),
    textbook_reference: textbookReference(row),
  };
}

function lessonDetail(
  row: Row,
  exercises: Row[],
  progressStatus: string,
  prev: Row | null,
  next: Row | null,
  videoWatchedSeconds = 0,
): Row {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    content_type: row.content_type,
    chapter_title: row.chapter_title,
    course_title: row.course_title,
    course_slug: row.course_slug,
    learning_objective: row.learning_objective,
    content_body: row.content_body,
    video_url: row.video_url,
    video_duration_seconds: num(row.video_duration_seconds),
    video_watched_seconds: videoWatchedSeconds,
    order: num(row.order),
    duration_minutes: num(row.duration_minutes),
    xp_reward: num(row.xp_reward),
    is_free_preview: Boolean(row.is_free_preview),
    exercise_count: exercises.length,
    progress_status: progressStatus,
    prev_lesson: prev ? { slug: prev.slug, title: prev.title } : null,
    next_lesson: next ? { slug: next.slug, title: next.title } : null,
    exercises: exercises.map(exerciseList),
    textbook_reference: textbookReference(row),
  };
}

function chapterList(
  chapter: Row,
  lessons: Row[],
  exerciseCounts: Map<number, number>,
  progress: Map<number, string>,
  finalAssessmentIds: Set<number>,
): Row {
  const total = lessons.length;
  const completed = lessons.filter((lesson) => {
    const status = progress.get(num(lesson.id));
    return status === "completed" || status === "mastered";
  }).length;
  return {
    id: chapter.id,
    title: chapter.title,
    slug: chapter.slug,
    order: num(chapter.order),
    xp_reward: num(chapter.xp_reward),
    lessons: lessons.map((lesson) => lessonList(lesson, exerciseCounts, progress)),
    progress_percentage: total > 0 ? pyRound((completed / total) * 100) : 0,
    is_final_assessment: finalAssessmentIds.has(num(chapter.id)),
    textbook_reference: textbookReference(chapter),
  };
}

// ─── Course cards (CourseListSerializer) ───────────────────────────────────

interface CourseCardFilters {
  slug?: string;
  trackId?: number;
  trackSlug?: string;
  difficulty?: string;
  language?: string;
  search?: string;
  orderBy?: string;
  limit?: number;
  offset?: number;
  userId?: number | null;
}

async function loadCourseCards(sql: Sql, filters: CourseCardFilters): Promise<Row[]> {
  const params: any[] = [];
  const uid = filters.userId != null ? bind(params, filters.userId) : null;

  const enrollmentStatus = uid
    ? `(SELECT en.status FROM learning_enrollment en WHERE en.user_id = ${uid} AND en.course_id = c.id LIMIT 1)`
    : "NULL";
  const completedLessons = uid
    ? `(SELECT count(*) FROM learning_lessonprogress lp
        JOIN learning_lesson l ON l.id = lp.lesson_id
        JOIN learning_chapter ch ON ch.id = l.chapter_id
        WHERE lp.user_id = ${uid}
          AND ch.course_id = c.id
          AND ch.is_active = true
          AND l.is_active = true
          AND lp.status IN ('completed', 'mastered'))::int`
    : "0";

  const conditions = ["c.is_active = true", "c.is_published = true"];
  if (filters.slug) conditions.push(`c.slug = ${bind(params, filters.slug)}`);
  if (filters.trackId != null) conditions.push(`c.track_id = ${bind(params, filters.trackId)}`);
  if (filters.trackSlug) conditions.push(`t.slug = ${bind(params, filters.trackSlug)}`);
  if (filters.difficulty) conditions.push(`c.difficulty = ${bind(params, filters.difficulty)}`);
  if (filters.language) conditions.push(`c.language = ${bind(params, filters.language)}`);
  if (filters.search) {
    const pattern = containsPattern(filters.search);
    conditions.push(
      `(c.title ILIKE ${bind(params, pattern)} OR c.description ILIKE ${bind(params, pattern)} OR c.subtitle ILIKE ${bind(params, pattern)})`,
    );
  }

  let sqlText = `
    SELECT c.id, c.slug, c.title, c.subtitle, c.description, c.thumbnail,
           c.track_id, t.title AS track_title, c.academic_class,
           c.difficulty, c.language, c.is_free, c.manual_estimated_hours,
           c.instructor, c.prerequisites, c.learning_objectives,
           (SELECT count(*) FROM learning_chapter ch
             WHERE ch.course_id = c.id AND ch.is_active = true)::int AS chapter_count,
           (SELECT count(*) FROM learning_lesson l
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE ch.course_id = c.id AND ch.is_active = true AND l.is_active = true)::int AS lesson_count,
           (SELECT count(*) FROM learning_exercise e
             JOIN learning_lesson l ON l.id = e.lesson_id
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE ch.course_id = c.id AND ch.is_active = true
               AND l.is_active = true AND e.is_active = true)::int AS exercise_count,
           (SELECT COALESCE(SUM(l.xp_reward), 0)::int FROM learning_lesson l
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE ch.course_id = c.id AND ch.is_active = true AND l.is_active = true) AS lesson_xp,
           (SELECT COALESCE(SUM(e.xp_reward), 0)::int FROM learning_exercise e
             JOIN learning_lesson l ON l.id = e.lesson_id
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE ch.course_id = c.id AND ch.is_active = true
               AND l.is_active = true AND e.is_active = true) AS exercise_xp,
           (SELECT COALESCE(SUM(l.duration_minutes), 0)::int FROM learning_lesson l
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE ch.course_id = c.id AND ch.is_active = true AND l.is_active = true) AS lesson_minutes,
           ${enrollmentStatus} AS enrollment_status,
           ${completedLessons} AS completed_lessons
    FROM learning_course c
    JOIN learning_careertrack t ON t.id = c.track_id
    WHERE ${conditions.join(" AND ")}
  `;

  sqlText += ` ORDER BY ${filters.orderBy ?? 'c.track_id ASC, c."order" ASC, c.title ASC'}`;
  if (filters.limit != null) {
    sqlText += ` LIMIT ${bind(params, filters.limit)}`;
    if (filters.offset != null) sqlText += ` OFFSET ${bind(params, filters.offset)}`;
  }

  return sql.unsafe<Row[]>(sqlText, params);
}

function serializeCourseCard(row: Row): Row {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    thumbnail: row.thumbnail,
    track: row.track_id,
    track_title: row.track_title,
    academic_class: row.academic_class,
    difficulty: row.difficulty,
    language: row.language,
    estimated_hours: estimatedHours(row),
    total_xp: num(row.lesson_xp) + num(row.exercise_xp),
    chapter_count: num(row.chapter_count),
    lesson_count: num(row.lesson_count),
    exercise_count: num(row.exercise_count),
    is_free: Boolean(row.is_free),
    enrolled: row.enrollment_status != null,
    progress_percentage:
      num(row.lesson_count) > 0
        ? pyRound((num(row.completed_lessons) / num(row.lesson_count)) * 100)
        : 0,
  };
}

// ─── Career tracks ─────────────────────────────────────────────────────────

function trackWhere(params: any[], category?: string, search?: string): string {
  let text = `
    t.is_active = true
    AND t.is_published = true
    AND EXISTS (
      SELECT 1 FROM learning_course c
      WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true
    )
  `;
  if (category) text += ` AND t.category = ${bind(params, category)}`;
  if (search) {
    const pattern = containsPattern(search);
    text += ` AND (t.title ILIKE ${bind(params, pattern)} OR t.description ILIKE ${bind(params, pattern)})`;
  }
  return text;
}

function trackListSelect(uidRef: string | null): string {
  const enrolled = uidRef
    ? `(SELECT EXISTS (
         SELECT 1 FROM learning_enrollment en
         JOIN learning_course c ON c.id = en.course_id
         WHERE en.user_id = ${uidRef}
           AND c.track_id = t.id AND c.is_active = true AND c.is_published = true
       ))`
    : "false";
  const completedLessons = uidRef
    ? `(SELECT count(*) FROM learning_lessonprogress lp
        JOIN learning_lesson l ON l.id = lp.lesson_id
        JOIN learning_chapter ch ON ch.id = l.chapter_id
        JOIN learning_course c ON c.id = ch.course_id
        WHERE lp.user_id = ${uidRef}
          AND c.track_id = t.id AND c.is_active = true AND c.is_published = true
          AND ch.is_active = true AND l.is_active = true
          AND lp.status IN ('completed', 'mastered'))::int`
    : "0";
  return `
    SELECT t.id, t.slug, t.title, t.description, t.icon, t.category,
           t.cover_image, t.learning_objectives, t.difficulty, t.estimated_hours,
           (SELECT count(*) FROM learning_course c
             WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true)::int AS course_count,
           (SELECT COALESCE(SUM(l.xp_reward), 0)::int FROM learning_lesson l
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             JOIN learning_course c ON c.id = ch.course_id
             WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true
               AND ch.is_active = true AND l.is_active = true) AS lesson_xp,
           (SELECT COALESCE(SUM(e.xp_reward), 0)::int FROM learning_exercise e
             JOIN learning_lesson l ON l.id = e.lesson_id
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             JOIN learning_course c ON c.id = ch.course_id
             WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true
               AND ch.is_active = true AND l.is_active = true AND e.is_active = true) AS exercise_xp,
           (SELECT count(*) FROM learning_lesson l
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             JOIN learning_course c ON c.id = ch.course_id
             WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true
               AND ch.is_active = true AND l.is_active = true)::int AS total_lessons,
           ${enrolled} AS enrolled,
           ${completedLessons} AS completed_lessons
    FROM learning_careertrack t
  `;
}

courses.get("/tracks/", async (c) => {
  const parsed = catalogueQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ detail: "Invalid query parameters." }, 400);
  const { category, search, ordering } = parsed.data;
  const page = parsePage(c);
  const sql = getSql(c.env);

  const countParams: any[] = [];
  const countWhere = trackWhere(countParams, category, search);
  const countRows = await sql.unsafe<Row[]>(
    `SELECT count(*)::int AS count FROM learning_careertrack t WHERE ${countWhere}`,
    countParams,
  );
  const total = num(countRows[0]?.count);

  const params: any[] = [];
  const uid = c.get("userId") ?? null;
  const uidRef = uid != null ? bind(params, uid) : null;
  const where = trackWhere(params, category, search);
  const order = orderClause(
    ordering,
    { order: 't."order"', title: "t.title", estimated_hours: "t.estimated_hours" },
    't."order" ASC, t.title ASC',
  );
  const limitRef = bind(params, page.pageSize);
  const offsetRef = bind(params, page.offset);
  const rows = await sql.unsafe<Row[]>(
    `${trackListSelect(uidRef)} WHERE ${where} ORDER BY ${order} LIMIT ${limitRef} OFFSET ${offsetRef}`,
    params,
  );

  const results = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    icon: row.icon,
    category: row.category,
    category_display: categoryLabel(row.category),
    cover_url: mediaUrl(c.env, row.cover_image),
    learning_objectives: row.learning_objectives ?? [],
    difficulty: row.difficulty,
    estimated_hours: num(row.estimated_hours),
    course_count: num(row.course_count),
    total_xp: num(row.lesson_xp) + num(row.exercise_xp),
    enrolled: Boolean(row.enrolled),
    progress_percentage:
      num(row.total_lessons) > 0
        ? pyRound((num(row.completed_lessons) / num(row.total_lessons)) * 100)
        : 0,
  }));

  return c.json(paginate(c, total, results, page));
});

courses.get("/tracks/:slug/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  if (!slug.success) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT id, slug, title, description, icon, category, cover_image,
           learning_objectives, difficulty, estimated_hours
    FROM learning_careertrack t
    WHERE t.slug = ${slug.data}
      AND t.is_active = true
      AND t.is_published = true
      AND EXISTS (
        SELECT 1 FROM learning_course c
        WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true
      )
    LIMIT 1
  `;
  const track = rows[0];
  if (!track) return c.json({ detail: "Not found." }, 404);

  const uid = c.get("userId") ?? null;
  const cards = await loadCourseCards(sql, {
    trackId: num(track.id),
    userId: uid,
    orderBy: 'c."order" ASC, c.title ASC',
  });
  const serializedCards = cards.map(serializeCourseCard);

  const totalLessons = cards.reduce((sum, row) => sum + num(row.lesson_count), 0);
  const completedLessons = cards.reduce((sum, row) => sum + num(row.completed_lessons), 0);

  let enrolledCourseCount = 0;
  let completedCourseCount = 0;
  let continueSlug: string | null = null;
  let bestProgress = -1;
  for (const row of cards) {
    const status = row.enrollment_status;
    if (status == null) continue;
    enrolledCourseCount += 1;
    if (status === "completed") completedCourseCount += 1;
    if (status === "completed" || status === "dropped") continue;
    const total = num(row.lesson_count);
    const progress = total > 0 ? num(row.completed_lessons) / total : 0;
    if (progress > bestProgress) {
      bestProgress = progress;
      continueSlug = String(row.slug);
    }
  }

  return c.json({
    id: track.id,
    slug: track.slug,
    title: track.title,
    description: track.description,
    icon: track.icon,
    category: track.category,
    category_display: categoryLabel(track.category),
    cover_url: mediaUrl(c.env, track.cover_image),
    learning_objectives: track.learning_objectives ?? [],
    difficulty: track.difficulty,
    estimated_hours: num(track.estimated_hours),
    courses: serializedCards,
    course_count: serializedCards.length,
    total_xp: serializedCards.reduce((sum, card) => sum + num(card.total_xp), 0),
    enrolled_course_count: enrolledCourseCount,
    completed_course_count: completedCourseCount,
    progress_percentage:
      totalLessons > 0 ? pyRound((completedLessons / totalLessons) * 100) : 0,
    continue_url_slug: continueSlug,
  });
});

// ─── Courses ───────────────────────────────────────────────────────────────

function courseWhere(params: any[], filters: z.infer<typeof catalogueQuery>): string {
  const conditions = ["c.is_active = true", "c.is_published = true"];
  if (filters.track) conditions.push(`t.slug = ${bind(params, filters.track)}`);
  if (filters.difficulty) conditions.push(`c.difficulty = ${bind(params, filters.difficulty)}`);
  if (filters.language) conditions.push(`c.language = ${bind(params, filters.language)}`);
  if (filters.search) {
    const pattern = containsPattern(filters.search);
    conditions.push(
      `(c.title ILIKE ${bind(params, pattern)} OR c.description ILIKE ${bind(params, pattern)} OR c.subtitle ILIKE ${bind(params, pattern)})`,
    );
  }
  return conditions.join(" AND ");
}

courses.get("/courses/", async (c) => {
  const parsed = catalogueQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ detail: "Invalid query parameters." }, 400);
  const page = parsePage(c);
  const sql = getSql(c.env);

  const countParams: any[] = [];
  const countWhere = courseWhere(countParams, parsed.data);
  const countRows = await sql.unsafe<Row[]>(
    `SELECT count(*)::int AS count FROM learning_course c JOIN learning_careertrack t ON t.id = c.track_id WHERE ${countWhere}`,
    countParams,
  );
  const total = num(countRows[0]?.count);

  const order = orderClause(
    parsed.data.ordering,
    {
      title: "c.title",
      order: 'c."order"',
      estimated_hours: "c.manual_estimated_hours",
      total_xp: "(lesson_xp + exercise_xp)",
    },
    'c.track_id ASC, c."order" ASC, c.title ASC',
  );

  const cards = await loadCourseCards(sql, {
    trackSlug: parsed.data.track,
    difficulty: parsed.data.difficulty,
    language: parsed.data.language,
    search: parsed.data.search,
    userId: c.get("userId") ?? null,
    orderBy: order,
    limit: page.pageSize,
    offset: page.offset,
  });

  return c.json(paginate(c, total, cards.map(serializeCourseCard), page));
});

courses.get("/courses/:slug/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  if (!slug.success) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const cards = await loadCourseCards(sql, { slug: slug.data, userId: uid });
  const card = cards[0];
  if (!card) return c.json({ detail: "Not found." }, 404);
  const courseId = num(card.id);

  const [progress, exerciseCounts, finalAssessmentIds, lessons, chapterRows, resources] =
    await Promise.all([
      loadProgressMap(sql, uid),
      loadExerciseCounts(sql, courseId),
      loadFinalAssessmentChapterIds(sql, courseId),
      loadCourseOutlineLessons(sql, courseId),
      sql`
        SELECT id, title, slug, description, "order", xp_reward,
               source_type, verification_status, textbook_board, textbook_class,
               textbook_unit, textbook_topic, textbook_pages
        FROM learning_chapter
        WHERE course_id = ${courseId} AND is_active = true
        ORDER BY "order", id
      `,
      sql`
        SELECT id, title, description, resource_type, file_url, file_name,
               file_size_bytes, "order"
        FROM learning_resource
        WHERE course_id = ${courseId}
        ORDER BY "order", id
      `,
    ]);

  const lessonsByChapter = new Map<number, Row[]>();
  for (const lesson of lessons) {
    const chapterId = num(lesson.chapter_id);
    const bucket = lessonsByChapter.get(chapterId);
    if (bucket) bucket.push(lesson);
    else lessonsByChapter.set(chapterId, [lesson]);
  }

  const chapters = chapterRows.map((chapter) =>
    chapterList(
      chapter,
      lessonsByChapter.get(num(chapter.id)) ?? [],
      exerciseCounts,
      progress,
      finalAssessmentIds,
    ),
  );

  let enrollment: Row | undefined;
  let totalLessons = 0;
  let completedLessons = 0;
  if (uid) {
    const enrollmentRows = await sql`
      SELECT id, last_lesson_id, status
      FROM learning_enrollment
      WHERE user_id = ${uid} AND course_id = ${courseId}
      LIMIT 1
    `;
    enrollment = enrollmentRows[0];
    const totals = await sql`
      SELECT
        (SELECT count(*) FROM learning_lesson l
          JOIN learning_chapter ch ON ch.id = l.chapter_id
          WHERE ch.course_id = ${courseId})::int AS total,
        (SELECT count(*) FROM learning_lessonprogress lp
          JOIN learning_lesson l ON l.id = lp.lesson_id
          JOIN learning_chapter ch ON ch.id = l.chapter_id
          WHERE ch.course_id = ${courseId}
            AND lp.user_id = ${uid}
            AND lp.status IN ('completed', 'mastered'))::int AS completed
    `;
    totalLessons = num(totals[0]?.total);
    completedLessons = num(totals[0]?.completed);
  }

  let resumeLesson: Row | null = null;
  if (uid) {
    if (enrollment?.last_lesson_id != null) {
      const lastRows = await sql`
        SELECT ${sql.unsafe(LESSON_COLUMNS)}
        ${sql.unsafe(LESSON_FROM)}
        WHERE l.id = ${enrollment.last_lesson_id}
        LIMIT 1
      `;
      const last = lastRows[0];
      if (last) {
        resumeLesson = lessonList(last, exerciseCounts, progress);
      }
    }
    if (!resumeLesson) {
      const firstIncomplete = lessons.find((lesson) => {
        const status = progress.get(num(lesson.id));
        return status !== "completed" && status !== "mastered";
      });
      if (firstIncomplete) {
        resumeLesson = lessonList(firstIncomplete, exerciseCounts, progress);
      }
    }
  }

  return c.json({
    id: card.id,
    slug: card.slug,
    title: card.title,
    subtitle: card.subtitle,
    description: card.description,
    thumbnail: card.thumbnail,
    track: card.track_id,
    track_title: card.track_title,
    difficulty: card.difficulty,
    language: card.language,
    estimated_hours: estimatedHours(card),
    total_xp: num(card.lesson_xp) + num(card.exercise_xp),
    instructor: card.instructor,
    prerequisites: card.prerequisites,
    learning_objectives: card.learning_objectives ?? [],
    is_free: Boolean(card.is_free),
    chapters,
    resources: resources.map((resource) => ({
      id: resource.id,
      title: resource.title,
      description: resource.description,
      resource_type: resource.resource_type,
      file_url: resource.file_url,
      file_name: resource.file_name,
      file_size_bytes: num(resource.file_size_bytes),
      order: num(resource.order),
    })),
    lesson_count: num(card.lesson_count),
    exercise_count: num(card.exercise_count),
    enrolled: enrollment != null,
    enrollment_id: enrollment?.id ?? null,
    resume_lesson: resumeLesson,
    progress_percentage:
      totalLessons > 0 ? pyRound((completedLessons / totalLessons) * 100) : 0,
  });
});

// ─── Chapters ──────────────────────────────────────────────────────────────

courses.get("/courses/:slug/chapters/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  if (!slug.success) return c.json({ detail: "Not found." }, 404);
  const page = parsePage(c);
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const countRows = await sql`
    SELECT count(*)::int AS count
    FROM learning_chapter ch
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND ch.is_active = true
  `;
  const total = num(countRows[0]?.count);

  const chapterRows = await sql`
    SELECT ch.id, ch.title, ch.slug, ch."order", ch.xp_reward,
           ch.source_type, ch.verification_status, ch.textbook_board,
           ch.textbook_class, ch.textbook_unit, ch.textbook_topic, ch.textbook_pages
    FROM learning_chapter ch
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND ch.is_active = true
    ORDER BY ch."order"
    LIMIT ${page.pageSize} OFFSET ${page.offset}
  `;

  const progress = await loadProgressMap(sql, uid);
  const exerciseCounts = await loadExerciseCounts(sql);
  const finalAssessmentIds = await loadFinalAssessmentChapterIds(sql);

  const lessonRows = await sql`
    SELECT l.id, l.title, l.slug, l.content_type, l."order",
           l.duration_minutes, l.xp_reward, l.chapter_id
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND ch.is_active = true
      AND l.is_active = true
    ORDER BY l.chapter_id, l."order"
  `;
  const lessonsByChapter = new Map<number, Row[]>();
  for (const lesson of lessonRows) {
    const chapterId = num(lesson.chapter_id);
    const bucket = lessonsByChapter.get(chapterId);
    if (bucket) bucket.push(lesson);
    else lessonsByChapter.set(chapterId, [lesson]);
  }

  const results = chapterRows.map((chapter) =>
    chapterList(
      chapter,
      lessonsByChapter.get(num(chapter.id)) ?? [],
      exerciseCounts,
      progress,
      finalAssessmentIds,
    ),
  );

  return c.json(paginate(c, total, results, page));
});

courses.get("/courses/:slug/chapters/:chapterSlug/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  const chapterSlug = slugSchema.safeParse(c.req.param("chapterSlug"));
  if (!slug.success || !chapterSlug.success) {
    return c.json({ detail: "Not found." }, 404);
  }
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const chapterRows = await sql`
    SELECT ch.id, ch.title, ch.slug, ch.description, ch."order", ch.xp_reward,
           ch.source_type, ch.verification_status, ch.textbook_board,
           ch.textbook_class, ch.textbook_unit, ch.textbook_topic, ch.textbook_pages,
           c.id AS course_id
    FROM learning_chapter ch
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND ch.slug = ${chapterSlug.data}
      AND ch.is_active = true
    LIMIT 1
  `;
  const chapter = chapterRows[0];
  if (!chapter) return c.json({ detail: "Not found." }, 404);
  const courseId = num(chapter.course_id);

  const progress = await loadProgressMap(sql, uid);
  const exerciseCounts = await loadExerciseCounts(sql);
  const allLessons = await loadCourseLessons(sql, courseId);
  const exercisesByLesson = await loadExercisesForCourse(sql, courseId);
  const finalAssessmentIds = await loadFinalAssessmentChapterIds(sql);

  const chapterLessons = allLessons.filter(
    (lesson) => num(lesson.chapter_id) === num(chapter.id),
  );

  const sessions = chapterLessons.map((lesson) => {
    const exercises = exercisesByLesson.get(num(lesson.id)) ?? [];
    const globalIndex = allLessons.indexOf(lesson);
    const prev = globalIndex > 0 ? allLessons[globalIndex - 1] ?? null : null;
    const next =
      globalIndex >= 0 && globalIndex < allLessons.length - 1
        ? allLessons[globalIndex + 1] ?? null
        : null;
    const status = progress.get(num(lesson.id)) ?? "not_started";
    return lessonDetail(lesson, exercises, status, prev, next);
  });

  return c.json({
    id: chapter.id,
    title: chapter.title,
    slug: chapter.slug,
    description: chapter.description,
    order: num(chapter.order),
    xp_reward: num(chapter.xp_reward),
    lessons: sessions,
    exercise_count: chapterLessons.reduce(
      (sum, lesson) => sum + (exerciseCounts.get(num(lesson.id)) ?? 0),
      0,
    ),
  });
});

// ─── Lessons ───────────────────────────────────────────────────────────────

courses.get("/courses/:slug/lessons/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  if (!slug.success) return c.json({ detail: "Not found." }, 404);
  const page = parsePage(c);
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const countRows = await sql`
    SELECT count(*)::int AS count
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND l.is_active = true
  `;
  const total = num(countRows[0]?.count);

  const lessonRows = await sql`
    SELECT l.id, l.title, l.slug, l.content_type, l."order",
           l.duration_minutes, l.xp_reward
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND l.is_active = true
    ORDER BY ch."order", l."order"
    LIMIT ${page.pageSize} OFFSET ${page.offset}
  `;

  const progress = await loadProgressMap(sql, uid);
  const exerciseCounts = await loadExerciseCounts(sql);
  const results = lessonRows.map((row) => lessonList(row, exerciseCounts, progress));

  return c.json(paginate(c, total, results, page));
});

courses.get("/courses/:slug/chapters/:chapterSlug/lessons/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  const chapterSlug = slugSchema.safeParse(c.req.param("chapterSlug"));
  if (!slug.success || !chapterSlug.success) {
    return c.json({ detail: "Not found." }, 404);
  }
  const page = parsePage(c);
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const countRows = await sql`
    SELECT count(*)::int AS count
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND ch.slug = ${chapterSlug.data}
      AND l.is_active = true
  `;
  const total = num(countRows[0]?.count);

  const lessonRows = await sql`
    SELECT l.id, l.title, l.slug, l.content_type, l."order",
           l.duration_minutes, l.xp_reward
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE c.slug = ${slug.data}
      AND c.is_active = true
      AND c.is_published = true
      AND ch.slug = ${chapterSlug.data}
      AND l.is_active = true
    ORDER BY l."order"
    LIMIT ${page.pageSize} OFFSET ${page.offset}
  `;

  const progress = await loadProgressMap(sql, uid);
  const exerciseCounts = await loadExerciseCounts(sql);
  const results = lessonRows.map((row) => lessonList(row, exerciseCounts, progress));

  return c.json(paginate(c, total, results, page));
});

courses.get("/lessons/:slug/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  if (!slug.success) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const targetRows = await sql`
    SELECT ${sql.unsafe(LESSON_COLUMNS)}
    ${sql.unsafe(LESSON_FROM)}
    WHERE l.slug = ${slug.data}
      AND l.is_active = true
      AND c.is_active = true
      AND c.is_published = true
    LIMIT 1
  `;
  const target = targetRows[0];
  if (!target) return c.json({ detail: "Not found." }, 404);
  const courseId = num(target.course_id);

  const progress = await loadProgressMap(sql, uid);
  const siblings = await loadCourseLessons(sql, courseId);
  const { previous: prev, next } = adjacentLessons(siblings, num(target.id));

  const exerciseRows = await sql`
    SELECT e.id, e.title, e.slug, e.exercise_type, e.difficulty, e.language,
           e.xp_reward, e."order",
           e.source_type, e.verification_status, e.textbook_board,
           e.textbook_class, e.textbook_unit, e.textbook_topic, e.textbook_pages,
           (SELECT count(*) FROM learning_hint h WHERE h.exercise_id = e.id)::int AS hint_count
    FROM learning_exercise e
    WHERE e.lesson_id = ${num(target.id)} AND e.is_active = true
    ORDER BY e."order"
  `;

  const status = progress.get(num(target.id)) ?? "not_started";
  const watchedRows = uid ? await sql`SELECT video_watched_seconds FROM learning_lessonprogress WHERE user_id = ${uid} AND lesson_id = ${num(target.id)} LIMIT 1` : [];
  return c.json(lessonDetail(target, exerciseRows, status, prev, next, num(watchedRows[0]?.video_watched_seconds)));
});

/** GET /courses/:slug/lessons/:lessonSlug/ - a single lesson, scoped to its course.
 *  Mirrors the global /lessons/:slug/ handler but additionally verifies the
 *  lesson belongs to the requested course, so a lesson can't be reached under
 *  the wrong course URL. */
courses.get("/courses/:slug/lessons/:lessonSlug/", async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  const lessonSlug = slugSchema.safeParse(c.req.param("lessonSlug"));
  if (!slug.success || !lessonSlug.success) {
    return c.json({ detail: "Not found." }, 404);
  }
  const sql = getSql(c.env);
  const uid = c.get("userId") ?? null;

  const targetRows = await sql`
    SELECT ${sql.unsafe(LESSON_COLUMNS)}
    ${sql.unsafe(LESSON_FROM)}
    WHERE l.slug = ${lessonSlug.data}
      AND c.slug = ${slug.data}
      AND l.is_active = true
      AND c.is_active = true
      AND c.is_published = true
    LIMIT 1
  `;
  const target = targetRows[0];
  if (!target) return c.json({ detail: "Not found." }, 404);
  const courseId = num(target.course_id);

  const progress = await loadProgressMap(sql, uid);
  const siblings = await loadCourseLessons(sql, courseId);
  const { previous: prev, next } = adjacentLessons(siblings, num(target.id));

  const exerciseRows = await sql`
    SELECT e.id, e.title, e.slug, e.exercise_type, e.difficulty, e.language,
           e.xp_reward, e."order",
           e.source_type, e.verification_status, e.textbook_board,
           e.textbook_class, e.textbook_unit, e.textbook_topic, e.textbook_pages,
           (SELECT count(*) FROM learning_hint h WHERE h.exercise_id = e.id)::int AS hint_count
    FROM learning_exercise e
    WHERE e.lesson_id = ${num(target.id)} AND e.is_active = true
    ORDER BY e."order"
  `;

  const status = progress.get(num(target.id)) ?? "not_started";
  const watchedRows = uid ? await sql`SELECT video_watched_seconds FROM learning_lessonprogress WHERE user_id = ${uid} AND lesson_id = ${num(target.id)} LIMIT 1` : [];
  return c.json(lessonDetail(target, exerciseRows, status, prev, next, num(watchedRows[0]?.video_watched_seconds)));
});

/** POST /lessons/:id/video-progress/ - save the real playback position. */
courses.post("/lessons/:id/video-progress/", requireAuth, async (c) => {
  const idParam = c.req.param("id");
  const lessonId = Number.parseInt(idParam ?? "", 10);
  if (!Number.isSafeInteger(lessonId) || lessonId <= 0) return c.json({ detail: "Not found." }, 404);
  const body = await c.req.json().catch(() => ({}));
  const seconds = Number(body.seconds);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400) return c.json({ detail: "Invalid video position." }, 400);
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const rows = await sql`SELECT id, video_duration_seconds FROM learning_lesson WHERE id = ${lessonId} AND is_active = true AND video_url <> '' LIMIT 1`;
  if (!rows[0]) return c.json({ detail: "Not found." }, 404);
  if (num(rows[0].video_duration_seconds) > 0 && seconds > num(rows[0].video_duration_seconds) + 2) {
    return c.json({ detail: "Video position is beyond the lesson duration." }, 400);
  }
  await sql`
    INSERT INTO learning_lessonprogress (user_id, lesson_id, status, time_spent_seconds, video_watched_seconds, updated_at)
    VALUES (${uid}, ${lessonId}, 'in_progress', 0, ${Math.floor(seconds)}, now())
    ON CONFLICT (user_id, lesson_id) DO UPDATE
    SET video_watched_seconds = ${Math.floor(seconds)},
        status = CASE WHEN learning_lessonprogress.status IN ('completed', 'mastered') THEN learning_lessonprogress.status ELSE 'in_progress' END,
        updated_at = now()
  `;
  return c.json({ saved: true, video_watched_seconds: Math.floor(seconds) });
});

/** POST /courses/:slug/enroll/ - enrol the current user in a course (idempotent). */
courses.post("/courses/:slug/enroll/", requireAuth, async (c) => {
  const slug = slugSchema.safeParse(c.req.param("slug"));
  if (!slug.success) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));

  const courseRows = await sql`
    SELECT id FROM learning_course
    WHERE slug = ${slug.data} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Not found." }, 404);
  const courseId = num(course.id);

  const enrollment = await sql`
    INSERT INTO learning_enrollment (user_id, course_id, status, enrolled_at, last_activity_at)
    VALUES (${uid}, ${courseId}, 'active', now(), now())
    ON CONFLICT (user_id, course_id) DO UPDATE SET status = 'active'
    RETURNING id, enrolled_at, status
  `;
  const row = enrollment[0];
  if (!row) return c.json({ detail: "Enrolment failed." }, 500);
  return c.json({
    id: num(row.id),
    course: courseId,
    course_slug: slug.data,
    status: asText(row.status),
    enrolled_at: iso(row.enrolled_at),
  }, 201);
});

/** POST /lessons/:id/complete/ - mark a lesson complete when all its exercises
 * are solved (or self-reported for exercise-free lessons), awarding XP once. */
courses.post("/lessons/:id/complete/", requireAuth, async (c) => {
  const idParam = c.req.param("id");
  if (!idParam) return c.json({ detail: "Not found." }, 404);
  const lessonId = Number.parseInt(idParam, 10);
  if (!Number.isFinite(lessonId)) {
    return c.json({ detail: "Not found." }, 404);
  }
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));

  const lessonRows = await sql`
    SELECT l.id, l.chapter_id, c.id AS course_id
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE l.id = ${lessonId} AND l.is_active = true
      AND ch.is_active = true AND c.is_active = true AND c.is_published = true
    LIMIT 1
  `;
  const lesson = lessonRows[0];
  if (!lesson) return c.json({ detail: "Not found." }, 404);

  // Serialize duplicate completion requests for this user/lesson pair. This
  // makes the progress check and XP award idempotent under concurrent clicks.
  await sql`SELECT pg_advisory_lock(${uid}, ${lessonId})`;
  try {
  const progress = await loadProgressMap(sql, uid);
  const already = progress.get(lessonId);

  const totalExercises = await sql`
    SELECT count(*)::int AS n FROM learning_exercise
    WHERE lesson_id = ${lessonId} AND is_active = true
  `;
  const solvedExercises = await sql`
    SELECT count(DISTINCT exercise_id)::int AS n FROM learning_exerciseattempt
    WHERE user_id = ${uid} AND exercise_id IN (
      SELECT id FROM learning_exercise WHERE lesson_id = ${lessonId} AND is_active = true
    ) AND status = 'correct'
  `;
  const total = num(totalExercises[0]?.n);
  const solved = num(solvedExercises[0]?.n);

  let status = "in_progress";
  let xpAwarded = 0;
  if (already !== "completed" && already !== "mastered") {
    if (total === 0 || solved >= total) {
      status = "completed";
      const xpRows = await sql`
        SELECT xp_reward FROM learning_lesson WHERE id = ${lessonId}
      `;
      xpAwarded = num(xpRows[0]?.xp_reward);
      await sql`
        INSERT INTO learning_lessonprogress (user_id, lesson_id, status, time_spent_seconds, video_watched_seconds, completed_at, updated_at)
        VALUES (${uid}, ${lessonId}, 'completed', 0, 0, now(), now())
        ON CONFLICT (user_id, lesson_id) DO UPDATE
        SET status = 'completed', time_spent_seconds = 0, video_watched_seconds = 0, completed_at = now(), updated_at = now()
      `;
      await sql`
        INSERT INTO learning_xptransaction (user_id, amount, action, description, created_at)
        VALUES (${uid}, ${xpAwarded}, 'lesson_complete',
          ${'Completed lesson ' + lessonId}, now())
      `;
    } else {
      await sql`
        INSERT INTO learning_lessonprogress (user_id, lesson_id, status, time_spent_seconds, video_watched_seconds, updated_at)
        VALUES (${uid}, ${lessonId}, 'in_progress', 0, 0, now())
        ON CONFLICT (user_id, lesson_id) DO UPDATE
        SET status = 'in_progress', time_spent_seconds = 0, video_watched_seconds = 0, updated_at = now()
      `;
    }
  } else {
    status = already;
  }

  const remaining = Math.max(total - solved, 0);
  return c.json({
    status,
    xp_awarded: xpAwarded,
    exercises_remaining: remaining,
    message: status === "completed"
      ? "Lesson completed."
      : `Solve ${remaining} more exercise${remaining !== 1 ? "s" : ""} to complete this lesson.`,
  });
  } finally {
    await sql`SELECT pg_advisory_unlock(${uid}, ${lessonId})`;
  }
});

/** GET /exercises/:id/ - public, answer-safe exercise detail. */
courses.get("/exercises/:id/", async (c) => {
  const idParam = c.req.param("id") ?? "";
  if (!/^\d+$/.test(idParam)) return c.json({ detail: "Not found." }, 404);
  const id = Number(idParam);
  if (!Number.isSafeInteger(id) || id <= 0) return c.json({ detail: "Not found." }, 404);

  const sql = getSql(c.env);
  const rows = await sql`
    SELECT e.id, e.title, e.slug, e.exercise_type, e.difficulty, e.language,
           e.instructions, e.context, e.constraints, e.expected_behavior,
           e.starter_code, e.expected_output, e.choices, e.xp_reward,
           e.max_attempts, e."order",
           l.title AS lesson_title, ch.title AS chapter_title,
           e.source_type, e.verification_status, e.textbook_board,
           e.textbook_class, e.textbook_unit, e.textbook_topic, e.textbook_pages
    FROM learning_exercise e
    JOIN learning_lesson l ON l.id = e.lesson_id
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course course ON course.id = ch.course_id
    WHERE e.id = ${id}
      AND e.is_active = true
      AND l.is_active = true
      AND course.is_active = true
      AND course.is_published = true
    LIMIT 1
  `;
  const exercise = rows[0];
  if (!exercise) return c.json({ detail: "Not found." }, 404);

  const hints = await sql`
    SELECT id, content, "order", reveals_solution, xp_penalty
    FROM learning_hint
    WHERE exercise_id = ${id}
    ORDER BY "order"
  `;
  return c.json(serializeExerciseDetail(exercise, hints));
});

/** POST /exercises/:id/run/ - execute learner code through the configured runner. */
courses.post("/exercises/:id/run/", requireAuth, async (c) => {
  const idParam = c.req.param("id");
  if (!idParam) return c.json({ detail: "Not found." }, 404);
  const exerciseId = Number.parseInt(idParam, 10);
  if (!Number.isFinite(exerciseId)) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));

  const rows = await sql`
    SELECT id, exercise_type, language, starter_code, test_cases
    FROM learning_exercise
    WHERE id = ${exerciseId} AND is_active = true
    LIMIT 1
  `;
  const exercise = rows[0];
  if (!exercise) return c.json({ detail: "Not found." }, 404);

  const body = await c.req.json().catch(() => ({}));
  const code = typeof body.code === "string" ? body.code : asText(exercise.starter_code);

  const execution = await executeInSandbox(c.env, { code, language: asText(exercise.language), stdin: typeof body.stdin === "string" ? body.stdin : "" });
  const cases = asJsonArray(exercise.test_cases);
  const testResults = cases.length && execution.status === "success"
    ? await runChallengeTestCases(c.env, code, asText(exercise.language), cases)
    : [];
  const attempt = await sql`
    INSERT INTO learning_exerciseattempt (user_id, exercise_id, status, submitted_code, output, error_message, feedback, test_results, hints_used, time_spent_seconds, xp_earned, attempt_number, created_at)
    VALUES (${uid}, ${exerciseId}, 'running', ${code}, ${execution.output}, ${execution.error}, ${execution.status === "success" ? "Code ran successfully." : execution.error}, ${JSON.stringify(testResults)}, 0, 0, 0,
      (SELECT COALESCE(MAX(attempt_number), 0) + 1 FROM learning_exerciseattempt
       WHERE user_id = ${uid} AND exercise_id = ${exerciseId}), now())
    RETURNING id
  `;
  return c.json({
    status: execution.status,
    output: execution.output,
    error: execution.error,
    execution_time_ms: execution.execution_time_ms,
    test_results: testResults.map(({ test, status: testStatus, message }) => ({ test, status: testStatus, message })),
    attempt_id: num(attempt[0]?.id),
  });
});

/** POST /exercises/:id/submit/ - grade answer-checkable exercises and award XP
 * once per user + exercise. Code exercises cannot be executed here. */
courses.post("/exercises/:id/submit/", requireAuth, async (c) => {
  const idParam = c.req.param("id");
  if (!idParam) return c.json({ detail: "Not found." }, 404);
  const exerciseId = Number.parseInt(idParam, 10);
  if (!Number.isFinite(exerciseId)) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));

  const exerciseRows = await sql`
    SELECT id, exercise_type, language, expected_output, choices, xp_reward,
           max_attempts, explain, lesson_id, test_cases, hidden_tests
    FROM learning_exercise
    WHERE id = ${exerciseId} AND is_active = true
    LIMIT 1
  `;
  const exercise = exerciseRows[0];
  if (!exercise) return c.json({ detail: "Not found." }, 404);

  const body = await c.req.json().catch(() => ({}));
  // Serialize retries and concurrent submissions for this learner/exercise.
  await sql`SELECT pg_advisory_lock(${uid}, ${exerciseId})`;
  try {
  const submissionId = typeof body.submission_id === "string" && body.submission_id
    ? body.submission_id
    : null;
  const code = typeof body.code === "string" ? body.code : "";
  const selectedAnswer = body.selected_answer;
  const timeSpent = typeof body.time_spent_seconds === "number"
    ? body.time_spent_seconds
    : 0;

  // Idempotent replay.
  if (submissionId) {
    const existingRows = await sql`
      SELECT id, status, feedback, output, error_message, test_results, xp_earned
      FROM learning_exerciseattempt
      WHERE submission_id = ${submissionId}
      LIMIT 1
    `;
    const existing = existingRows[0];
    if (existing) {
      return c.json({
        status: existing.status,
        feedback: existing.feedback,
        output: existing.output,
        error: existing.error_message,
        test_results: existing.test_results ?? [],
        xp_earned: num(existing.xp_earned),
        correct_answer: null,
        explain: asText(exercise.explain),
        attempt_id: num(existing.id),
        duplicate: true,
      });
    }
  }

  // Attempt limit.
  const prior = await sql`
    SELECT count(*) FILTER (WHERE status <> 'running')::int AS n, count(*) FILTER (WHERE status = 'correct')::int AS solved
    FROM learning_exerciseattempt
    WHERE user_id = ${uid} AND exercise_id = ${exerciseId}
  `;
  const priorCount = num(prior[0]?.n);
  const alreadySolved = num(prior[0]?.solved) > 0;
  const maxAttempts = num(exercise.max_attempts);
  if (maxAttempts > 0 && priorCount >= maxAttempts && !alreadySolved) {
    return c.json({ detail: "Attempt limit reached for this exercise." }, 400);
  }

  // Grade.
  const exerciseType = asText(exercise.exercise_type);
  let status = "incorrect";
  let feedback = "";
  let output = "";
  let error = "";
  const testResults: unknown[] = [];
  let correctAnswer: unknown = null;

  if (exerciseType === "multiple_choice") {
    const choices = asJsonArray(exercise.choices);
    const correct = choices.find((c: any) => c.is_correct);
    correctAnswer = correct ? correct.id : null;
    status = String(selectedAnswer) === String(correctAnswer) ? "correct" : "incorrect";
    feedback = status === "correct" ? "Correct answer." : "Incorrect answer.";
  } else if (exerciseType === "multiple_select") {
    const choices = asJsonArray(exercise.choices);
    const correctIds = new Set(choices.filter((c: any) => c.is_correct).map((c: any) => c.id));
    const submitted = Array.isArray(selectedAnswer) ? selectedAnswer : [selectedAnswer];
    const submittedIds = new Set(submitted.map(String));
    status = correctIds.size > 0
      && [...correctIds].every((id) => submittedIds.has(id))
      && submittedIds.size === correctIds.size
      ? "correct" : "incorrect";
    correctAnswer = [...correctIds];
    feedback = status === "correct" ? "Correct answer." : "Incorrect answer.";
  } else if (exerciseType === "fill_blank" || exerciseType === "output_prediction") {
    correctAnswer = asText(exercise.expected_output);
    const submitted = String(selectedAnswer ?? code).trim();
    const expected = correctAnswer ? String(correctAnswer).trim() : "";
    status = expected && submitted.toLowerCase() === expected.toLowerCase() ? "correct" : "incorrect";
    feedback = status === "correct" ? "Correct answer." : "Incorrect answer.";
    output = submitted;
  } else {
    const visible = asJsonArray(exercise.test_cases);
    const hidden = asJsonArray(exercise.hidden_tests);
    const tests = [...visible, ...hidden];
    if (tests.length === 0) {
      status = "running";
      feedback = "This code exercise has no configured test cases, so it cannot be graded yet.";
      error = "tests_unavailable";
    } else {
      const graded = await runChallengeTestCases(c.env, code, asText(exercise.language), tests);
      testResults.push(...graded.slice(0, visible.length).map(({ test, status: testStatus, message, expected, actual }) => ({ test, status: testStatus, message, expected, actual })));
      const hiddenStatuses = graded.slice(visible.length).map(({ test, status: testStatus, message }) => ({ test: visible.length + test, status: testStatus, message }));
      testResults.push(...hiddenStatuses);
      if (graded.some((test) => test.status === "pending" || test.status === "error")) {
        status = "running";
        feedback = "The sandbox could not finish grading this submission. Try again when execution is available.";
        error = "sandbox_unavailable";
      } else {
        status = graded.length > 0 && graded.every((test) => test.status === "passed") ? "correct" : "incorrect";
        feedback = status === "correct" ? "All tests passed." : "One or more tests did not pass.";
      }
    }
  }

  const xpEarned = status === "correct" && !alreadySolved ? num(exercise.xp_reward) : 0;

  const attempt = await sql`
    INSERT INTO learning_exerciseattempt (
      user_id, exercise_id, submission_id, status, submitted_code, selected_answer,
      output, error_message, feedback, test_results, time_spent_seconds, hints_used, xp_earned,
      attempt_number, created_at
    )
    VALUES (
      ${uid}, ${exerciseId}, ${submissionId}, ${status}, ${code},
      ${selectedAnswer != null ? JSON.stringify(selectedAnswer) : null},
      ${output}, ${error}, ${feedback}, ${JSON.stringify(testResults)}, ${timeSpent},
      0, ${xpEarned}, ${priorCount + 1}, now()
    )
    RETURNING id
  `;
  const attemptId = num(attempt[0]?.id);

  // Award XP once per user + exercise.
  if (xpEarned > 0) {
    const existingXp = await sql`
      SELECT id FROM learning_xptransaction
      WHERE user_id = ${uid} AND action = 'exercise_complete'
        AND description = ${'Completed exercise ' + exerciseId}
      LIMIT 1
    `;
    if (!existingXp[0]) {
      await sql`
        INSERT INTO learning_xptransaction (user_id, amount, action, description, created_at)
        VALUES (${uid}, ${xpEarned}, 'exercise_complete',
          ${'Completed exercise ' + exerciseId}, now())
      `;
    }
  }

  return c.json({
    status,
    feedback,
    output,
    error,
    test_results: testResults,
    xp_earned: xpEarned,
    correct_answer: correctAnswer,
    explain: asText(exercise.explain),
    attempt_id: attemptId,
    duplicate: false,
  });
  } finally {
    await sql`SELECT pg_advisory_unlock(${uid}, ${exerciseId})`;
  }
});

/** GET /exercises/:id/hint/ - next available hint. */
courses.get("/exercises/:id/hint/", requireAuth, async (c) => {
  const idParam = c.req.param("id");
  if (!idParam) return c.json({ detail: "Not found." }, 404);
  const exerciseId = Number.parseInt(idParam, 10);
  if (!Number.isFinite(exerciseId)) return c.json({ detail: "Not found." }, 404);
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));

  const hintsUsed = await sql`
    SELECT count(*)::int AS n FROM learning_exerciseattempt
    WHERE user_id = ${uid} AND exercise_id = ${exerciseId}
  `;
  const used = num(hintsUsed[0]?.n);

  const hintRows = await sql`
    SELECT id, content, "order", reveals_solution, xp_penalty
    FROM learning_hint
    WHERE exercise_id = ${exerciseId}
    ORDER BY "order"
    LIMIT 1 OFFSET ${used}
  `;
  const hint = hintRows[0];
  if (!hint) {
    return c.json({ hint: null, message: "No hints available." });
  }
  return c.json({
    hint: asText(hint.content),
    order: num(hint.order),
    reveals_solution: Boolean(hint.reveals_solution),
    xp_penalty: num(hint.xp_penalty),
  });
});

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asJsonArray(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export default courses;
