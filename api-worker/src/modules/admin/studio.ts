import type { Context, Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql, type Sql } from "../../database/client";

type Row = Record<string, any>;

// ---------------------------------------------------------------------------
// Course Creation Studio
//
// The admin studio UI works against a bundle document (course + nested
// chapters -> lessons -> exercises + resources + stats + permissions) and a
// set of authoring endpoints. These handlers implement that contract on top of
// the normalized learning_* tables. All table/column identifiers used in
// dynamic SQL come from the static lists below.
// ---------------------------------------------------------------------------

const NON_NULL_TEXTBOOK_DEFAULTS = {
  source_type: "",
  textbook_board: "",
  textbook_class: "",
  textbook_pages: "",
  textbook_topic: "",
  textbook_unit: "",
  verification_status: "",
};

const COURSE_TEXT_FIELDS = [
  "title", "subtitle", "description", "difficulty", "language", "instructor",
  "prerequisites", "academic_class", "thumbnail", "cover_image",
];
const COURSE_BOOL_FIELDS = [
  "is_free", "sequential_learning", "require_all_lessons",
  "require_final_assessment", "certification_enabled",
];
const COURSE_NUMBER_FIELDS = [
  "order", "certification_passing_score", "xp_completion_reward",
  "manual_estimated_hours",
];
const LESSON_TEXT_FIELDS = [
  "title", "slug", "content_type", "learning_objective", "content_body",
  "video_url", "instructor_notes",
];
const EXERCISE_TEXT_FIELDS = [
  "title", "slug", "exercise_type", "instructions", "context", "constraints",
  "expected_behavior", "explain", "difficulty", "language", "starter_code",
  "solution_code", "expected_output",
];

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function bool(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function parseId(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function slugify(value: unknown): string {
  const s = String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return s || "item";
}

async function readBody(c: Context<AppEnv>): Promise<Row> {
  const parsed = await c.req.json().catch(() => ({}));
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Row) : {};
}

/** Finds a free slug, scoped to a parent column when one is provided. */
async function uniqueSlug(
  sql: Sql,
  table: string,
  base: unknown,
  scope?: { column: string; id: number },
  excludeId?: number | null,
): Promise<string> {
  const root = slugify(base);
  let candidate = root;
  let counter = 1;
  for (;;) {
    const params: unknown[] = [candidate];
    let where = "slug = $1";
    let extra = "";
    if (scope) {
      params.push(scope.id);
      where += ` AND "${scope.column}" = $${params.length}`;
    }
    if (excludeId != null) {
      params.push(excludeId);
      extra = ` AND id <> $${params.length}`;
    }
    const rows: Row[] = await (sql.unsafe as any)(
      `SELECT id FROM ${table} WHERE ${where}${extra} LIMIT 1`,
      params,
    );
    if (rows.length === 0) return candidate;
    counter += 1;
    candidate = `${root}-${counter}`;
  }
}

// Columns stored as jsonb receive JSON text; without an explicit ::jsonb cast
// the driver would JSON-encode the string a second time.
const JSONB_COLUMNS = new Set([
  "learning_objectives", "tags", "completion_condition", "choices", "test_cases", "hidden_tests",
  "metadata",
]);

function jsonText(value: unknown, fallback: unknown): string {
  if (typeof value === "string") {
    try {
      JSON.parse(value);
      return value;
    } catch {
      return JSON.stringify(fallback);
    }
  }
  return JSON.stringify(value ?? fallback);
}

async function insertRow(sql: Sql, table: string, data: Row): Promise<Row | undefined> {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  const cols = entries.map(([k]) => `"${k}"`).join(", ");
  const placeholders = entries
    .map(([k], i) => (JSONB_COLUMNS.has(k) ? `($${i + 1}::text)::jsonb` : `$${i + 1}`))
    .join(", ");
  const rows: Row[] = await (sql.unsafe as any)(
    `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) RETURNING *`,
    entries.map(([, v]) => v),
  );
  return rows[0];
}

async function updateRow(sql: Sql, table: string, id: number, data: Row): Promise<Row | undefined> {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  const sets = entries.map(([k], i) =>
    JSONB_COLUMNS.has(k) ? `"${k}" = ($${i + 2}::text)::jsonb` : `"${k}" = $${i + 2}`,
  );
  sets.push("updated_at = now()");
  const rows: Row[] = await (sql.unsafe as any)(
    `UPDATE ${table} SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
    [id, ...entries.map(([, v]) => v)],
  );
  return rows[0];
}

function sameInstant(a: unknown, b: unknown): boolean {
  // Driver timestamps arrive as Date objects; String(Date) drops milliseconds,
  // which would make an unchanged record look stale.
  const instant = (value: unknown) =>
    value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  const left = instant(a);
  const right = instant(b);
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------

function serializeExercise(row: Row): Row {
  return {
    ...row,
    id: num(row.id),
    lesson: num(row.lesson_id),
    lesson_id: num(row.lesson_id),
    xp_reward: num(row.xp_reward),
    max_attempts: num(row.max_attempts),
    order: num(row.order),
    is_active: Boolean(row.is_active),
    is_final_assessment: Boolean(row.is_final_assessment),
  };
}

function serializeLesson(row: Row, exercises: Row[]): Row {
  const chapterId = num(row.chapter_id);
  const prerequisite = row.prerequisite_id == null ? null : num(row.prerequisite_id);
  return {
    ...row,
    id: num(row.id),
    chapter: chapterId,
    chapter_id: chapterId,
    order: num(row.order),
    duration_minutes: num(row.duration_minutes),
    xp_reward: num(row.xp_reward),
    video_duration_seconds: num(row.video_duration_seconds),
    estimated_reading_minutes: num(row.estimated_reading_minutes),
    is_active: Boolean(row.is_active),
    is_required: row.is_required !== false,
    is_free_preview: Boolean(row.is_free_preview),
    prerequisite,
    prerequisite_id: prerequisite,
    exercise_count: exercises.length,
    exercises,
  };
}

function publicationState(totalLessons: number, publishedLessons: number): string {
  if (totalLessons === 0) return "empty";
  if (publishedLessons === 0) return "draft";
  if (publishedLessons === totalLessons) return "published";
  return "partial";
}

function serializeChapter(row: Row, lessons: Row[]): Row {
  const published = lessons.filter((lesson) => lesson.is_active).length;
  return {
    ...row,
    id: num(row.id),
    order: num(row.order),
    xp_reward: num(row.xp_reward),
    is_active: Boolean(row.is_active),
    published_lesson_count: published,
    publication_state: publicationState(lessons.length, published),
    lessons,
  };
}

function serializeCourse(row: Row, prerequisiteCourses: Row[], totalXp: number): Row {
  return {
    ...row,
    id: num(row.id),
    subtitle: row.subtitle ?? "",
    description: row.description ?? "",
    thumbnail: row.thumbnail ?? "",
    cover_image: row.cover_image ?? "",
    category: row.category_id == null ? null : num(row.category_id),
    category_title: row.category_title ?? "",
    track: row.track_id == null ? null : num(row.track_id),
    track_title: row.track_title ?? "",
    instructor: row.instructor ?? "",
    instructor_user: row.instructor_user_id == null ? null : num(row.instructor_user_id),
    instructor_user_name: row.instructor_user_name ?? "",
    prerequisites: row.prerequisites ?? "",
    academic_class: row.academic_class ?? "",
    prerequisite_courses: prerequisiteCourses.map((p) => ({
      id: num(p.id),
      title: String(p.title ?? ""),
      slug: String(p.slug ?? ""),
    })),
    learning_objectives: Array.isArray(row.learning_objectives) ? row.learning_objectives : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    is_free: Boolean(row.is_free),
    order: num(row.order),
    is_published: Boolean(row.is_published),
    is_active: Boolean(row.is_active),
    sequential_learning: Boolean(row.sequential_learning),
    require_all_lessons: Boolean(row.require_all_lessons),
    require_final_assessment: Boolean(row.require_final_assessment),
    certification_enabled: Boolean(row.certification_enabled),
    certification_passing_score: num(row.certification_passing_score),
    xp_completion_reward: num(row.xp_completion_reward),
    estimated_hours: num(row.manual_estimated_hours),
    manual_estimated_hours: num(row.manual_estimated_hours),
    total_xp: totalXp,
  };
}

/** Loads the full studio bundle for a course, or null when it does not exist. */
export async function loadStudioBundle(sql: Sql, courseId: number): Promise<Row | null> {
  const courseRows: Row[] = await (sql.unsafe as any)(
    `SELECT c.*, t.title AS track_title, cat.title AS category_title,
            iu.username AS instructor_user_name
     FROM learning_course c
     LEFT JOIN learning_careertrack t ON t.id = c.track_id
     LEFT JOIN learning_coursecategory cat ON cat.id = c.category_id
     LEFT JOIN auth_user iu ON iu.id = c.instructor_user_id
     WHERE c.id = $1 LIMIT 1`,
    [courseId],
  );
  const course = courseRows[0];
  if (!course) return null;

  const chapters: Row[] = await (sql.unsafe as any)(
    `SELECT * FROM learning_chapter WHERE course_id = $1 ORDER BY "order" ASC, id ASC`,
    [courseId],
  );
  const lessons: Row[] = await (sql.unsafe as any)(
    `SELECT l.* FROM learning_lesson l
     JOIN learning_chapter ch ON ch.id = l.chapter_id
     WHERE ch.course_id = $1
     ORDER BY l."order" ASC, l.id ASC`,
    [courseId],
  );
  const exercises: Row[] = await (sql.unsafe as any)(
    `SELECT e.* FROM learning_exercise e
     JOIN learning_lesson l ON l.id = e.lesson_id
     JOIN learning_chapter ch ON ch.id = l.chapter_id
     WHERE ch.course_id = $1
     ORDER BY e."order" ASC, e.id ASC`,
    [courseId],
  );
  const resources: Row[] = await (sql.unsafe as any)(
    `SELECT * FROM learning_resource WHERE course_id = $1 ORDER BY "order" ASC, id ASC`,
    [courseId],
  );
  const prerequisiteCourses: Row[] = await (sql.unsafe as any)(
    `SELECT c.id, c.title, c.slug
     FROM learning_course_prerequisite_courses pc
     JOIN learning_course c ON c.id = pc.to_course_id
     WHERE pc.from_course_id = $1
     ORDER BY c.title ASC`,
    [courseId],
  );
  const enrollmentRows: Row[] = await (sql.unsafe as any)(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'completed')::int AS completed
     FROM learning_enrollment WHERE course_id = $1`,
    [courseId],
  );

  const exercisesByLesson = new Map<number, Row[]>();
  for (const exercise of exercises) {
    const key = num(exercise.lesson_id);
    const list = exercisesByLesson.get(key) ?? [];
    list.push(serializeExercise(exercise));
    exercisesByLesson.set(key, list);
  }
  const lessonsByChapter = new Map<number, Row[]>();
  for (const lesson of lessons) {
    const key = num(lesson.chapter_id);
    const list = lessonsByChapter.get(key) ?? [];
    list.push(lesson);
    lessonsByChapter.set(key, list);
  }

  let lessonCount = 0;
  let publishedLessonCount = 0;
  let totalXp = 0;
  const bundleChapters: Row[] = chapters.map((chapter) => {
    const chapterLessons = (lessonsByChapter.get(num(chapter.id)) ?? []).map((lesson) => {
      const lessonExercises = exercisesByLesson.get(num(lesson.id)) ?? [];
      lessonCount += 1;
      if (Boolean(lesson.is_active)) {
        publishedLessonCount += 1;
        totalXp += num(lesson.xp_reward);
        for (const exercise of lessonExercises) {
          if (exercise.is_active) totalXp += num(exercise.xp_reward);
        }
      }
      return serializeLesson(lesson, lessonExercises);
    });
    return serializeChapter(chapter, chapterLessons);
  });

  return {
    course: serializeCourse(course, prerequisiteCourses, totalXp),
    chapters: bundleChapters,
    resources: resources.map((resource) => ({
      id: num(resource.id),
      title: resource.title ?? "",
      resource_type: resource.resource_type ?? "",
      url: resource.file_url ?? "",
      file_url: resource.file_url ?? "",
      file_name: resource.file_name ?? "",
      description: resource.description ?? "",
      order: num(resource.order),
      is_active: Boolean(resource.is_active),
    })),
    stats: {
      chapter_count: bundleChapters.length,
      lesson_count: lessonCount,
      published_lesson_count: publishedLessonCount,
      enrollment_count: num(enrollmentRows[0]?.total),
      completion_count: num(enrollmentRows[0]?.completed),
      total_xp: totalXp,
    },
    permissions: { can_edit: true, can_publish: true, can_archive: true },
  };
}

function findChapter(bundle: Row, chapterId: number): Row | undefined {
  return (bundle.chapters as Row[]).find((chapter) => chapter.id === chapterId);
}

function findLesson(bundle: Row, lessonId: number): Row | undefined {
  for (const chapter of bundle.chapters as Row[]) {
    const lesson = (chapter.lessons as Row[]).find((item) => item.id === lessonId);
    if (lesson) return lesson;
  }
  return undefined;
}

function findExercise(bundle: Row, lessonId: number, exerciseId: number): Row | undefined {
  const lesson = findLesson(bundle, lessonId);
  return lesson ? (lesson.exercises as Row[]).find((item) => item.id === exerciseId) : undefined;
}

// ---------------------------------------------------------------------------
// Publish checklist
// ---------------------------------------------------------------------------

export function buildPublishChecklist(bundle: Row): Row {
  const blocking: Row[] = [];
  const warnings: Row[] = [];
  const course = bundle.course as Row;
  const chapters = bundle.chapters as Row[];
  const lessons = chapters.flatMap((chapter) => chapter.lessons as Row[]);
  const activeLessons = lessons.filter((lesson) => lesson.is_active);

  if (!String(course.title ?? "").trim()) {
    blocking.push({ code: "missing_title", message: "The course needs a title before publishing.", severity: "blocking" });
  }
  if (chapters.length === 0) {
    blocking.push({ code: "no_chapters", message: "Add at least one chapter before publishing.", severity: "blocking" });
  }
  if (lessons.length === 0) {
    blocking.push({ code: "no_lessons", message: "Add at least one lesson before publishing.", severity: "blocking" });
  } else if (activeLessons.length === 0) {
    blocking.push({ code: "no_active_lessons", message: "Publish at least one lesson so learners have something to open.", severity: "blocking" });
  }

  const emptyLessons = activeLessons.filter((lesson) => {
    const hasBody = String(lesson.content_body ?? "").trim().length > 0;
    const hasVideo = String(lesson.video_url ?? "").trim().length > 0;
    const hasExercises = (lesson.exercises as Row[]).length > 0;
    return !hasBody && !hasVideo && !hasExercises;
  });
  for (const lesson of emptyLessons) {
    blocking.push({
      code: "lesson_missing_content",
      message: `Lesson "${lesson.title}" has no content, video or exercises.`,
      severity: "blocking",
      target: { lesson_id: lesson.id },
    });
  }

  if (!String(course.description ?? "").trim()) {
    warnings.push({ code: "missing_description", message: "Add a course description so learners know what to expect.", severity: "warning" });
  }
  const withoutObjective = activeLessons.filter((lesson) => !String(lesson.learning_objective ?? "").trim());
  if (withoutObjective.length > 0) {
    warnings.push({
      code: "lessons_missing_objective",
      message: `${withoutObjective.length} published lesson${withoutObjective.length === 1 ? "" : "s"} have no learning objective.`,
      severity: "warning",
    });
  }
  const withoutExercises = activeLessons.filter((lesson) => (lesson.exercises as Row[]).length === 0);
  if (withoutExercises.length > 0) {
    warnings.push({
      code: "lessons_without_exercises",
      message: `${withoutExercises.length} published lesson${withoutExercises.length === 1 ? "" : "s"} have no practice exercises.`,
      severity: "warning",
    });
  }
  const emptyChapters = chapters.filter((chapter) => (chapter.lessons as Row[]).length === 0);
  if (emptyChapters.length > 0) {
    warnings.push({
      code: "empty_chapters",
      message: `${emptyChapters.length} chapter${emptyChapters.length === 1 ? " is" : "s are"} empty.`,
      severity: "warning",
    });
  }

  return {
    ok: blocking.length === 0,
    blocking,
    warnings,
    checked_at: new Date().toISOString(),
    counts: {
      chapters: chapters.length,
      lessons: lessons.length,
      published_lessons: activeLessons.length,
      draft_lessons: lessons.length - activeLessons.length,
      exercises: lessons.reduce((sum, lesson) => sum + (lesson.exercises as Row[]).length, 0),
    },
  };
}

// ---------------------------------------------------------------------------
// Request body mapping
// ---------------------------------------------------------------------------

function extractCourseFields(body: Row): Row {
  const src: Row =
    body.course && typeof body.course === "object" && !Array.isArray(body.course)
      ? (body.course as Row)
      : body;
  const out: Row = {};
  for (const key of COURSE_TEXT_FIELDS) {
    if (key in src && src[key] !== undefined) out[key] = src[key] == null ? "" : String(src[key]);
  }
  if ("slug" in src && src.slug !== undefined && String(src.slug).trim()) out.slug = String(src.slug);
  for (const key of COURSE_BOOL_FIELDS) {
    if (key in src && src[key] !== undefined) out[key] = bool(src[key]);
  }
  for (const key of COURSE_NUMBER_FIELDS) {
    if (key in src && src[key] !== undefined && src[key] !== null && src[key] !== "") out[key] = num(src[key]);
  }
  if ("estimated_hours" in src && !("manual_estimated_hours" in src) && src.estimated_hours !== undefined && src.estimated_hours !== null && src.estimated_hours !== "") {
    out.manual_estimated_hours = num(src.estimated_hours);
  }
  if ("learning_objectives" in src && src.learning_objectives !== undefined) {
    out.learning_objectives = JSON.stringify(Array.isArray(src.learning_objectives) ? src.learning_objectives : []);
  }
  if ("tags" in src && src.tags !== undefined) {
    out.tags = JSON.stringify(Array.isArray(src.tags) ? src.tags : []);
  }
  const relation = (keys: string[], column: string) => {
    for (const key of keys) {
      if (key in src) {
        const value = src[key];
        out[column] = value === null || value === "" || value === undefined ? null : parseId(value);
        return;
      }
    }
  };
  relation(["track", "track_id"], "track_id");
  relation(["category", "category_id"], "category_id");
  relation(["instructor_user", "instructor_user_id"], "instructor_user_id");
  return out;
}

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

function serializeAuditLog(row: Row): Row {
  const meta =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as Row)
      : {};
  return {
    id: num(row.id),
    admin_user: row.user_id == null ? null : num(row.user_id),
    admin_name: String(row.admin_name ?? row.identifier ?? "System"),
    action: String(row.event ?? ""),
    target_type: String(meta.target_type ?? "auth"),
    target_id: String(meta.target_id ?? row.user_id ?? ""),
    target_repr: String(meta.label ?? meta.target_repr ?? row.identifier ?? row.event ?? ""),
    metadata: meta,
    ip_address: row.ip_address == null ? null : String(row.ip_address),
    user_agent: String(row.user_agent ?? ""),
    timestamp: row.created_at,
  };
}

/** Records an authoring action in the shared audit log. Never throws. */
async function recordStudioAudit(
  c: Context<AppEnv>,
  event: string,
  identifier: string,
  metadata: Row,
): Promise<void> {
  try {
    const sql = getSql(c.env);
    await insertRow(sql, "learning_authenticationauditlog", {
      event,
      identifier: String(identifier ?? "").slice(0, 250) || "studio",
      ip_address: c.req.header("cf-connecting-ip") ?? null,
      user_agent: String(c.req.header("user-agent") ?? "").slice(0, 500),
      metadata: JSON.stringify(metadata),
      created_at: new Date(),
      user_id: c.get("userId") ?? null,
    });
  } catch {
    // Audit logging must never block an authoring change.
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerCourseStudioRoutes(admin: Hono<AppEnv>): void {
  /** GET /api/admin/course-studio/ - flat list of courses for pickers. */
  admin.get("/course-studio/", async (c) => {
    const sql = getSql(c.env);
    const rows = await sql`
      SELECT c.*, t.title AS track_title,
             COUNT(DISTINCT ch.id)::int AS chapter_count,
             COUNT(DISTINCT l.id)::int AS lesson_count
      FROM learning_course c
      LEFT JOIN learning_careertrack t ON t.id = c.track_id
      LEFT JOIN learning_chapter ch ON ch.course_id = c.id
      LEFT JOIN learning_lesson l ON l.chapter_id = ch.id
      GROUP BY c.id, t.title
      ORDER BY c.updated_at DESC NULLS LAST, c.id DESC
    `;
    return c.json(rows);
  });

  /** POST /api/admin/course-studio/ - create a draft course and return its bundle. */
  admin.post("/course-studio/", async (c) => {
    const sql = getSql(c.env);
    const body = await readBody(c);
    const data = extractCourseFields(body);
    const title = String(data.title ?? "").trim();
    if (!title) return c.json({ detail: "Course title is required." }, 400);
    const trackId = parseId(data.track_id);
    if (trackId == null) return c.json({ detail: "Choose a learning track for this course." }, 400);
    const trackRows: Row[] = await (sql.unsafe as any)(
      `SELECT id FROM learning_careertrack WHERE id = $1 LIMIT 1`,
      [trackId],
    );
    if (!trackRows[0]) return c.json({ detail: "The selected learning track does not exist." }, 400);
    const categoryId = parseId(data.category_id);
    if (categoryId != null) {
      const categoryRows: Row[] = await (sql.unsafe as any)(
        `SELECT id FROM learning_coursecategory WHERE id = $1 LIMIT 1`,
        [categoryId],
      );
      if (!categoryRows[0]) return c.json({ detail: "The selected course category does not exist." }, 400);
    }

    const maxOrder = await sql`SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_course`;
    const now = new Date();
    const row: Row = {
      slug: await uniqueSlug(sql, "learning_course", data.slug || title),
      title,
      subtitle: data.subtitle ?? "",
      description: data.description ?? "",
      thumbnail: data.thumbnail ?? "",
      cover_image: data.cover_image ?? null,
      difficulty: data.difficulty || "beginner",
      language: data.language || "python",
      instructor: data.instructor ?? "",
      prerequisites: data.prerequisites ?? "",
      academic_class: data.academic_class ?? "",
      learning_objectives: data.learning_objectives ?? JSON.stringify([]),
      tags: data.tags ?? JSON.stringify([]),
      is_free: data.is_free ?? true,
      order: data.order ?? num(maxOrder[0]?.m) + 1,
      is_active: true,
      is_published: false,
      created_at: now,
      updated_at: now,
      track_id: trackId,
      category_id: categoryId,
      instructor_user_id: parseId(data.instructor_user_id),
      created_by_id: c.get("userId") ?? null,
      certification_enabled: data.certification_enabled ?? true,
      certification_passing_score: data.certification_passing_score ?? 70,
      require_all_lessons: data.require_all_lessons ?? true,
      require_final_assessment: data.require_final_assessment ?? false,
      manual_estimated_hours: data.manual_estimated_hours ?? 0,
      sequential_learning: data.sequential_learning ?? false,
      xp_completion_reward: data.xp_completion_reward ?? 100,
    };
    const inserted = await insertRow(sql, "learning_course", row);
    if (!inserted) return c.json({ detail: "Could not create the course." }, 500);
    const newId = num(inserted.id);
    await recordStudioAudit(c, "studio.course_created", `course:${newId}`, {
      label: `Created course "${title}"`, course_title: title, course_id: newId,
      target_type: "course", target_id: newId, fields: ["created"],
    });
    const bundle = await loadStudioBundle(sql, newId);
    return c.json(bundle, 201);
  });

  /** GET /api/admin/course-studio/:id/ and /:id/bundle/ - full studio bundle. */
  const getBundle = async (c: Context<AppEnv>) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const bundle = await loadStudioBundle(sql, id);
    if (!bundle) return c.json({ detail: "Not found." }, 404);
    return c.json(bundle);
  };
  admin.get("/course-studio/:id/", getBundle);
  admin.get("/course-studio/:id/bundle/", getBundle);

  /** PATCH /api/admin/course-studio/:id/ - update course fields (optimistic lock). */
  admin.patch("/course-studio/:id/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const existingRows: Row[] = await (sql.unsafe as any)(
      `SELECT id, title, slug, updated_at FROM learning_course WHERE id = $1 LIMIT 1`,
      [id],
    );
    const existing = existingRows[0];
    if (!existing) return c.json({ detail: "Not found." }, 404);
    if (body.expected_updated_at && !sameInstant(existing.updated_at, body.expected_updated_at)) {
      return c.json({ detail: "This course was changed elsewhere. Please reload." }, 409);
    }
    const data = extractCourseFields(body);
    if ("title" in data && !String(data.title).trim()) data.title = String(existing.title ?? "");
    if ("track_id" in data) {
      if (data.track_id == null) return c.json({ detail: "Every course must belong to a learning track." }, 400);
      const trackRows: Row[] = await (sql.unsafe as any)(
        `SELECT id FROM learning_careertrack WHERE id = $1 LIMIT 1`,
        [data.track_id],
      );
      if (!trackRows[0]) return c.json({ detail: "The selected learning track does not exist." }, 400);
    }
    if ("category_id" in data && data.category_id != null) {
      const categoryRows: Row[] = await (sql.unsafe as any)(
        `SELECT id FROM learning_coursecategory WHERE id = $1 LIMIT 1`,
        [data.category_id],
      );
      if (!categoryRows[0]) return c.json({ detail: "The selected course category does not exist." }, 400);
    }
    if ("slug" in data) data.slug = await uniqueSlug(sql, "learning_course", data.slug, undefined, id);
    if (Object.keys(data).length > 0) {
      await updateRow(sql, "learning_course", id, data);
    } else {
      await (sql.unsafe as any)(`UPDATE learning_course SET updated_at = now() WHERE id = $1`, [id]);
    }
    await recordStudioAudit(c, "studio.course_updated", `course:${id}`, {
      label: `Updated course "${data.title ?? existing.title}"`, course_title: data.title ?? existing.title,
      course_id: id, target_type: "course", target_id: id,
      fields: Object.keys(data).length > 0 ? Object.keys(data) : ["saved"],
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  // ----------------------------- Chapters ---------------------------------

  admin.post("/course-studio/:id/chapters/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    if (courseId == null) return c.json({ detail: "Not found." }, 404);
    const courseRows: Row[] = await (sql.unsafe as any)(`SELECT id FROM learning_course WHERE id = $1 LIMIT 1`, [courseId]);
    if (!courseRows[0]) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const title = String(body.title ?? "").trim() || "Untitled chapter";
    const maxOrder: Row[] = await (sql.unsafe as any)(
      `SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_chapter WHERE course_id = $1`,
      [courseId],
    );
    const now = new Date();
    const row: Row = {
      course_id: courseId,
      title,
      slug: await uniqueSlug(sql, "learning_chapter", body.slug || title, { column: "course_id", id: courseId }),
      description: String(body.description ?? ""),
      order: body.order !== undefined && body.order !== null ? num(body.order) : num(maxOrder[0]?.m) + 1,
      xp_reward: num(body.xp_reward),
      is_active: body.is_active === undefined ? true : bool(body.is_active),
      created_at: now,
      updated_at: now,
      ...NON_NULL_TEXTBOOK_DEFAULTS,
    };
    const inserted = await insertRow(sql, "learning_chapter", row);
    if (!inserted) return c.json({ detail: "Could not create the chapter." }, 500);
    await recordStudioAudit(c, "studio.chapter_created", `course:${courseId}`, {
      label: `Created chapter "${title}"`, course_id: courseId, chapter_id: num(inserted.id),
      target_type: "chapter", target_id: num(inserted.id), fields: ["created"],
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findChapter(bundle!, num(inserted.id)) ?? serializeChapter(inserted, []), 201);
  });

  admin.post("/course-studio/:id/chapters/reorder/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    if (courseId == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const items = Array.isArray(body.items) ? (body.items as Row[]) : [];
    let updated = 0;
    for (const item of items) {
      const chapterId = parseId(item?.id);
      if (chapterId == null) continue;
      const rows: Row[] = await (sql.unsafe as any)(
        `UPDATE learning_chapter SET "order" = $1, updated_at = now()
         WHERE id = $2 AND course_id = $3 RETURNING id`,
        [num(item.order), chapterId, courseId],
      );
      updated += rows.length;
    }
    return c.json({ status: "ok", updated });
  });

  admin.patch("/course-studio/:id/chapters/:chapterId/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const chapterId = parseId(c.req.param("chapterId"));
    if (courseId == null || chapterId == null) return c.json({ detail: "Not found." }, 404);
    const existingRows: Row[] = await (sql.unsafe as any)(
      `SELECT * FROM learning_chapter WHERE id = $1 AND course_id = $2 LIMIT 1`,
      [chapterId, courseId],
    );
    if (!existingRows[0]) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const data: Row = {};
    if (typeof body.title === "string" && body.title.trim()) data.title = body.title.trim();
    if (typeof body.slug === "string" && body.slug.trim()) {
      data.slug = await uniqueSlug(sql, "learning_chapter", body.slug, { column: "course_id", id: courseId }, chapterId);
    }
    if ("description" in body) data.description = String(body.description ?? "");
    if ("order" in body) data.order = num(body.order);
    if ("xp_reward" in body) data.xp_reward = num(body.xp_reward);
    if ("is_active" in body) data.is_active = bool(body.is_active);
    await updateRow(sql, "learning_chapter", chapterId, data);
    await recordStudioAudit(c, "studio.chapter_updated", `course:${courseId}`, {
      label: `Updated chapter "${existingRows[0].title}"`, course_id: courseId, chapter_id: chapterId,
      target_type: "chapter", target_id: chapterId, fields: Object.keys(data),
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findChapter(bundle!, chapterId));
  });

  admin.delete("/course-studio/:id/chapters/:chapterId/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const chapterId = parseId(c.req.param("chapterId"));
    if (courseId == null || chapterId == null) return c.json({ detail: "Not found." }, 404);
    const owned: Row[] = await (sql.unsafe as any)(
      `SELECT id, title FROM learning_chapter WHERE id = $1 AND course_id = $2 LIMIT 1`,
      [chapterId, courseId],
    );
    if (!owned[0]) return c.json({ detail: "Not found." }, 404);
    const used: Row[] = await (sql.unsafe as any)(
      `SELECT count(*)::int AS n FROM learning_lessonprogress lp
       JOIN learning_lesson l ON l.id = lp.lesson_id WHERE l.chapter_id = $1`,
      [chapterId],
    );
    const attempted: Row[] = await (sql.unsafe as any)(
      `SELECT count(*)::int AS n FROM learning_exerciseattempt ea
       JOIN learning_exercise e ON e.id = ea.exercise_id
       JOIN learning_lesson l ON l.id = e.lesson_id WHERE l.chapter_id = $1`,
      [chapterId],
    );
    if (num(used[0]?.n) > 0 || num(attempted[0]?.n) > 0) {
      return c.json({ detail: "This chapter has lessons learners have already started and cannot be deleted." }, 400);
    }
    await sql.begin(async (tx: any) => {
      await tx`UPDATE learning_lesson SET prerequisite_id = NULL
               WHERE prerequisite_id IN (SELECT id FROM learning_lesson WHERE chapter_id = ${chapterId})
                 AND chapter_id <> ${chapterId}`;
      await tx`DELETE FROM learning_hint WHERE exercise_id IN (
                 SELECT e.id FROM learning_exercise e JOIN learning_lesson l ON l.id = e.lesson_id
                 WHERE l.chapter_id = ${chapterId})`;
      await tx`DELETE FROM learning_exercise WHERE lesson_id IN (
                 SELECT id FROM learning_lesson WHERE chapter_id = ${chapterId})`;
      await tx`DELETE FROM learning_lesson WHERE chapter_id = ${chapterId}`;
      await tx`DELETE FROM learning_chapter WHERE id = ${chapterId} AND course_id = ${courseId}`;
    });
    await recordStudioAudit(c, "studio.chapter_deleted", `course:${courseId}`, {
      label: `Deleted chapter "${owned[0].title ?? chapterId}"`, course_id: courseId, chapter_id: chapterId,
      target_type: "chapter", target_id: chapterId, fields: ["deleted"],
    });
    return c.json({ status: "deleted", id: chapterId });
  });

  admin.post("/course-studio/:id/chapters/:chapterId/duplicate/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const chapterId = parseId(c.req.param("chapterId"));
    if (courseId == null || chapterId == null) return c.json({ detail: "Not found." }, 404);
    const chapterRows: Row[] = await (sql.unsafe as any)(
      `SELECT * FROM learning_chapter WHERE id = $1 AND course_id = $2 LIMIT 1`,
      [chapterId, courseId],
    );
    const source = chapterRows[0];
    if (!source) return c.json({ detail: "Not found." }, 404);
    const sourceLessons: Row[] = await (sql.unsafe as any)(
      `SELECT * FROM learning_lesson WHERE chapter_id = $1 ORDER BY "order" ASC, id ASC`,
      [chapterId],
    );
    const maxOrder: Row[] = await (sql.unsafe as any)(
      `SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_chapter WHERE course_id = $1`,
      [courseId],
    );
    const now = new Date();
    const chapterTitle = `${source.title} (copy)`;
    const newChapter = await insertRow(sql, "learning_chapter", {
      course_id: courseId,
      title: chapterTitle,
      slug: await uniqueSlug(sql, "learning_chapter", `${source.slug}-copy`, { column: "course_id", id: courseId }),
      description: source.description ?? "",
      order: num(maxOrder[0]?.m) + 1,
      xp_reward: num(source.xp_reward),
      is_active: Boolean(source.is_active),
      created_at: now,
      updated_at: now,
      source_type: source.source_type ?? "",
      textbook_board: source.textbook_board ?? "",
      textbook_class: source.textbook_class ?? "",
      textbook_pages: source.textbook_pages ?? "",
      textbook_topic: source.textbook_topic ?? "",
      textbook_unit: source.textbook_unit ?? "",
      verification_status: source.verification_status ?? "",
    });
    if (!newChapter) return c.json({ detail: "Could not duplicate the chapter." }, 500);
    const newChapterId = num(newChapter.id);
    for (const lesson of sourceLessons) {
      const lessonTitle = `${lesson.title} (copy)`;
      const newLesson = await insertRow(sql, "learning_lesson", {
        chapter_id: newChapterId,
        title: lessonTitle,
        slug: await uniqueSlug(sql, "learning_lesson", `${lesson.slug}-copy`, { column: "chapter_id", id: newChapterId }),
        content_type: lesson.content_type ?? "text",
        learning_objective: lesson.learning_objective ?? "",
        content_body: lesson.content_body ?? "",
        video_url: lesson.video_url ?? "",
        video_duration_seconds: num(lesson.video_duration_seconds),
        order: num(lesson.order),
        duration_minutes: num(lesson.duration_minutes),
        xp_reward: num(lesson.xp_reward),
        is_free_preview: Boolean(lesson.is_free_preview),
        is_active: Boolean(lesson.is_active),
        created_at: now,
        updated_at: now,
        source_type: lesson.source_type ?? "",
        textbook_board: lesson.textbook_board ?? "",
        textbook_class: lesson.textbook_class ?? "",
        textbook_pages: lesson.textbook_pages ?? "",
        textbook_topic: lesson.textbook_topic ?? "",
        textbook_unit: lesson.textbook_unit ?? "",
        verification_status: lesson.verification_status ?? "",
        completion_condition: jsonText(lesson.completion_condition, {}),
        estimated_reading_minutes: num(lesson.estimated_reading_minutes),
        instructor_notes: lesson.instructor_notes ?? "",
        is_required: lesson.is_required !== false,
        prerequisite_id: null,
      });
      if (!newLesson) continue;
      const newLessonId = num(newLesson.id);
      const sourceExercises: Row[] = await (sql.unsafe as any)(
        `SELECT * FROM learning_exercise WHERE lesson_id = $1 ORDER BY "order" ASC, id ASC`,
        [num(lesson.id)],
      );
      for (const exercise of sourceExercises) {
        await insertRow(sql, "learning_exercise", {
          lesson_id: newLessonId,
          title: `${exercise.title} (copy)`,
          slug: await uniqueSlug(sql, "learning_exercise", `${exercise.slug}-copy`, { column: "lesson_id", id: newLessonId }),
          exercise_type: exercise.exercise_type ?? "code",
          instructions: exercise.instructions ?? "",
          context: exercise.context ?? "",
          constraints: exercise.constraints ?? "",
          expected_behavior: exercise.expected_behavior ?? "",
          explain: exercise.explain ?? "",
          difficulty: exercise.difficulty ?? "beginner",
          language: exercise.language ?? "python",
          starter_code: exercise.starter_code ?? "",
          solution_code: exercise.solution_code ?? "",
          expected_output: exercise.expected_output ?? "",
          choices: jsonText(exercise.choices, []),
          test_cases: jsonText(exercise.test_cases, []),
          hidden_tests: jsonText(exercise.hidden_tests, []),
          xp_reward: num(exercise.xp_reward),
          max_attempts: num(exercise.max_attempts) || 3,
          order: num(exercise.order),
          is_active: Boolean(exercise.is_active),
          is_final_assessment: Boolean(exercise.is_final_assessment),
          created_at: now,
          updated_at: now,
          source_type: "",
          textbook_board: "",
          textbook_class: "",
          textbook_pages: "",
          textbook_topic: "",
          textbook_unit: "",
          verification_status: "",
        });
      }
    }
    await recordStudioAudit(c, "studio.chapter_duplicated", `course:${courseId}`, {
      label: `Duplicated chapter "${source.title}"`, course_id: courseId, chapter_id: newChapterId,
      target_type: "chapter", target_id: newChapterId, fields: ["duplicated"],
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findChapter(bundle!, newChapterId), 201);
  });

  // ----------------------------- Lessons ----------------------------------

  admin.post("/course-studio/:id/lessons/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    if (courseId == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const chapterId = parseId(body.chapter ?? body.chapter_id);
    if (chapterId == null) return c.json({ detail: "Choose a chapter for this lesson." }, 400);
    const chapterRows: Row[] = await (sql.unsafe as any)(
      `SELECT id FROM learning_chapter WHERE id = $1 AND course_id = $2 LIMIT 1`,
      [chapterId, courseId],
    );
    if (!chapterRows[0]) return c.json({ detail: "Chapter not found in this course." }, 400);
    const title = String(body.title ?? "").trim() || "Untitled lesson";
    const maxOrder: Row[] = await (sql.unsafe as any)(
      `SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_lesson WHERE chapter_id = $1`,
      [chapterId],
    );
    let prerequisiteId = parseId(body.prerequisite ?? body.prerequisite_id);
    if (prerequisiteId != null) {
      const prereqRows: Row[] = await (sql.unsafe as any)(
        `SELECT l.id FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id
         WHERE l.id = $1 AND ch.course_id = $2 LIMIT 1`,
        [prerequisiteId, courseId],
      );
      if (!prereqRows[0]) prerequisiteId = null;
    }
    const now = new Date();
    const row: Row = {
      chapter_id: chapterId,
      title,
      slug: await uniqueSlug(sql, "learning_lesson", body.slug || title, { column: "chapter_id", id: chapterId }),
      content_type: String(body.content_type ?? "text"),
      learning_objective: String(body.learning_objective ?? ""),
      content_body: String(body.content_body ?? ""),
      video_url: String(body.video_url ?? ""),
      video_duration_seconds: num(body.video_duration_seconds),
      order: body.order !== undefined && body.order !== null ? num(body.order) : num(maxOrder[0]?.m) + 1,
      duration_minutes: body.duration_minutes !== undefined && body.duration_minutes !== null ? num(body.duration_minutes) : 10,
      xp_reward: body.xp_reward !== undefined && body.xp_reward !== null ? num(body.xp_reward) : 10,
      is_free_preview: bool(body.is_free_preview),
      is_active: body.is_active === undefined ? false : bool(body.is_active),
      created_at: now,
      updated_at: now,
      ...NON_NULL_TEXTBOOK_DEFAULTS,
      completion_condition: jsonText(body.completion_condition, {}),
      estimated_reading_minutes: num(body.estimated_reading_minutes),
      instructor_notes: String(body.instructor_notes ?? ""),
      is_required: body.is_required === undefined ? true : bool(body.is_required),
      prerequisite_id: prerequisiteId,
    };
    const inserted = await insertRow(sql, "learning_lesson", row);
    if (!inserted) return c.json({ detail: "Could not create the lesson." }, 500);
    await recordStudioAudit(c, "studio.lesson_created", `course:${courseId}`, {
      label: `Created lesson "${title}"`, course_id: courseId, chapter_id: chapterId, lesson_id: num(inserted.id),
      target_type: "lesson", target_id: num(inserted.id), fields: ["created"],
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findLesson(bundle!, num(inserted.id)) ?? serializeLesson(inserted, []), 201);
  });

  admin.post("/course-studio/:id/lessons/reorder/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    if (courseId == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const items = Array.isArray(body.items) ? (body.items as Row[]) : [];
    let updated = 0;
    for (const item of items) {
      const lessonId = parseId(item?.id);
      if (lessonId == null) continue;
      const targetChapter = parseId(item.chapter);
      if (targetChapter != null) {
        const rows: Row[] = await (sql.unsafe as any)(
          `UPDATE learning_lesson l SET "order" = $1, chapter_id = $2, updated_at = now()
           FROM learning_chapter ch
           WHERE l.id = $3 AND ch.id = $4 AND ch.course_id = $5 AND l.chapter_id = ch.id
           RETURNING l.id`,
          [num(item.order), targetChapter, lessonId, targetChapter, courseId],
        );
        updated += rows.length;
      } else {
        const rows: Row[] = await (sql.unsafe as any)(
          `UPDATE learning_lesson l SET "order" = $1, updated_at = now()
           FROM learning_chapter ch
           WHERE l.id = $2 AND ch.id = l.chapter_id AND ch.course_id = $3
           RETURNING l.id`,
          [num(item.order), lessonId, courseId],
        );
        updated += rows.length;
      }
    }
    return c.json({ status: "ok", updated });
  });

  admin.post("/course-studio/:id/lessons/bulk-publish/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    if (courseId == null) return c.json({ detail: "Not found." }, 404);
    const courseRows: Row[] = await (sql.unsafe as any)(`SELECT id FROM learning_course WHERE id = $1 LIMIT 1`, [courseId]);
    if (!courseRows[0]) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const rawIds = Array.isArray(body.lessons) ? (body.lessons as unknown[]) : [];
    const ids = rawIds.map((v) => parseId(v)).filter((v): v is number => v != null);
    const isActive = body.is_active === undefined ? true : bool(body.is_active);
    let updated = 0;
    if (ids.length > 0) {
      const placeholders = ids.map((_, i) => `$${i + 3}`).join(", ");
      const rows: Row[] = await (sql.unsafe as any)(
        `UPDATE learning_lesson SET is_active = $1, updated_at = now()
         WHERE chapter_id IN (SELECT id FROM learning_chapter WHERE course_id = $2)
           AND id IN (${placeholders})
         RETURNING id`,
        [isActive, courseId, ...ids],
      );
      updated = rows.length;
    }
    const bundle = await loadStudioBundle(sql, courseId);
    const checklist = buildPublishChecklist(bundle!);
    return c.json({ status: "ok", updated, checklist });
  });

  admin.patch("/course-studio/:id/lessons/:lessonId/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    if (courseId == null || lessonId == null) return c.json({ detail: "Not found." }, 404);
    const existingRows: Row[] = await (sql.unsafe as any)(
      `SELECT l.* FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE l.id = $1 AND ch.course_id = $2 LIMIT 1`,
      [lessonId, courseId],
    );
    const existing = existingRows[0];
    if (!existing) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    if (body.expected_updated_at && !sameInstant(existing.updated_at, body.expected_updated_at)) {
      return c.json({ detail: "This lesson was changed elsewhere. Please reload." }, 409);
    }
    const data: Row = {};
    for (const key of LESSON_TEXT_FIELDS) {
      if (key in body && body[key] !== undefined) data[key] = body[key] == null ? "" : String(body[key]);
    }
    if ("title" in data && !data.title.trim()) data.title = String(existing.title);
    if ("video_duration_seconds" in body && body.video_duration_seconds !== undefined) data.video_duration_seconds = num(body.video_duration_seconds);
    if ("duration_minutes" in body && body.duration_minutes !== undefined) data.duration_minutes = num(body.duration_minutes);
    if ("xp_reward" in body && body.xp_reward !== undefined) data.xp_reward = num(body.xp_reward);
    if ("estimated_reading_minutes" in body && body.estimated_reading_minutes !== undefined) data.estimated_reading_minutes = num(body.estimated_reading_minutes);
    if ("order" in body && body.order !== undefined) data.order = num(body.order);
    if ("is_free_preview" in body) data.is_free_preview = bool(body.is_free_preview);
    if ("is_active" in body) data.is_active = bool(body.is_active);
    if ("is_required" in body) data.is_required = bool(body.is_required);
    if ("completion_condition" in body) data.completion_condition = jsonText(body.completion_condition, {});
    if ("prerequisite" in body || "prerequisite_id" in body) {
      const prerequisiteId = parseId(body.prerequisite ?? body.prerequisite_id);
      if (prerequisiteId === lessonId) return c.json({ detail: "A lesson cannot be its own prerequisite." }, 400);
      data.prerequisite_id = prerequisiteId;
    }
    let chapterId = num(existing.chapter_id);
    if ("chapter" in body || "chapter_id" in body) {
      const requested = parseId(body.chapter ?? body.chapter_id);
      if (requested == null) return c.json({ detail: "Choose a chapter for this lesson." }, 400);
      const chapterRows: Row[] = await (sql.unsafe as any)(
        `SELECT id FROM learning_chapter WHERE id = $1 AND course_id = $2 LIMIT 1`,
        [requested, courseId],
      );
      if (!chapterRows[0]) return c.json({ detail: "Chapter not found in this course." }, 400);
      chapterId = requested;
      data.chapter_id = requested;
    }
    if ("slug" in data || "chapter_id" in data) {
      data.slug = await uniqueSlug(
        sql,
        "learning_lesson",
        data.slug || existing.slug,
        { column: "chapter_id", id: chapterId },
        lessonId,
      );
    }
    await updateRow(sql, "learning_lesson", lessonId, data);
    await recordStudioAudit(c, "studio.lesson_updated", `course:${courseId}`, {
      label: `Updated lesson "${data.title ?? existing.title}"`, course_id: courseId, lesson_id: lessonId,
      target_type: "lesson", target_id: lessonId, fields: Object.keys(data),
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findLesson(bundle!, lessonId));
  });

  admin.delete("/course-studio/:id/lessons/:lessonId/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    if (courseId == null || lessonId == null) return c.json({ detail: "Not found." }, 404);
    const owned: Row[] = await (sql.unsafe as any)(
      `SELECT l.id, l.title FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE l.id = $1 AND ch.course_id = $2 LIMIT 1`,
      [lessonId, courseId],
    );
    if (!owned[0]) return c.json({ detail: "Not found." }, 404);
    const used: Row[] = await (sql.unsafe as any)(
      `SELECT count(*)::int AS n FROM learning_lessonprogress WHERE lesson_id = $1`,
      [lessonId],
    );
    const attempted: Row[] = await (sql.unsafe as any)(
      `SELECT count(*)::int AS n FROM learning_exerciseattempt ea
       JOIN learning_exercise e ON e.id = ea.exercise_id WHERE e.lesson_id = $1`,
      [lessonId],
    );
    if (num(used[0]?.n) > 0 || num(attempted[0]?.n) > 0) {
      return c.json({ detail: "This lesson has learner progress and cannot be deleted." }, 400);
    }
    await sql.begin(async (tx: any) => {
      await tx`UPDATE learning_lesson SET prerequisite_id = NULL WHERE prerequisite_id = ${lessonId}`;
      await tx`DELETE FROM learning_hint WHERE exercise_id IN (SELECT id FROM learning_exercise WHERE lesson_id = ${lessonId})`;
      await tx`DELETE FROM learning_exercise WHERE lesson_id = ${lessonId}`;
      await tx`DELETE FROM learning_lesson WHERE id = ${lessonId}`;
    });
    await recordStudioAudit(c, "studio.lesson_deleted", `course:${courseId}`, {
      label: `Deleted lesson "${owned[0].title ?? lessonId}"`, course_id: courseId, lesson_id: lessonId,
      target_type: "lesson", target_id: lessonId, fields: ["deleted"],
    });
    return c.json({ status: "deleted", id: lessonId });
  });

  admin.post("/course-studio/:id/lessons/:lessonId/duplicate/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    if (courseId == null || lessonId == null) return c.json({ detail: "Not found." }, 404);
    const lessonRows: Row[] = await (sql.unsafe as any)(
      `SELECT l.* FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE l.id = $1 AND ch.course_id = $2 LIMIT 1`,
      [lessonId, courseId],
    );
    const source = lessonRows[0];
    if (!source) return c.json({ detail: "Not found." }, 404);
    const chapterId = num(source.chapter_id);
    const maxOrder: Row[] = await (sql.unsafe as any)(
      `SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_lesson WHERE chapter_id = $1`,
      [chapterId],
    );
    const now = new Date();
    const title = `${source.title} (copy)`;
    const newLesson = await insertRow(sql, "learning_lesson", {
      chapter_id: chapterId,
      title,
      slug: await uniqueSlug(sql, "learning_lesson", `${source.slug}-copy`, { column: "chapter_id", id: chapterId }),
      content_type: source.content_type ?? "text",
      learning_objective: source.learning_objective ?? "",
      content_body: source.content_body ?? "",
      video_url: source.video_url ?? "",
      video_duration_seconds: num(source.video_duration_seconds),
      order: num(maxOrder[0]?.m) + 1,
      duration_minutes: num(source.duration_minutes),
      xp_reward: num(source.xp_reward),
      is_free_preview: Boolean(source.is_free_preview),
      is_active: Boolean(source.is_active),
      created_at: now,
      updated_at: now,
      source_type: source.source_type ?? "",
      textbook_board: source.textbook_board ?? "",
      textbook_class: source.textbook_class ?? "",
      textbook_pages: source.textbook_pages ?? "",
      textbook_topic: source.textbook_topic ?? "",
      textbook_unit: source.textbook_unit ?? "",
      verification_status: source.verification_status ?? "",
      completion_condition: jsonText(source.completion_condition, {}),
      estimated_reading_minutes: num(source.estimated_reading_minutes),
      instructor_notes: source.instructor_notes ?? "",
      is_required: source.is_required !== false,
      prerequisite_id: null,
    });
    if (!newLesson) return c.json({ detail: "Could not duplicate the lesson." }, 500);
    const newLessonId = num(newLesson.id);
    const sourceExercises: Row[] = await (sql.unsafe as any)(
      `SELECT * FROM learning_exercise WHERE lesson_id = $1 ORDER BY "order" ASC, id ASC`,
      [lessonId],
    );
    for (const exercise of sourceExercises) {
      await insertRow(sql, "learning_exercise", {
        lesson_id: newLessonId,
        title: `${exercise.title} (copy)`,
        slug: await uniqueSlug(sql, "learning_exercise", `${exercise.slug}-copy`, { column: "lesson_id", id: newLessonId }),
        exercise_type: exercise.exercise_type ?? "code",
        instructions: exercise.instructions ?? "",
        context: exercise.context ?? "",
        constraints: exercise.constraints ?? "",
        expected_behavior: exercise.expected_behavior ?? "",
        explain: exercise.explain ?? "",
        difficulty: exercise.difficulty ?? "beginner",
        language: exercise.language ?? "python",
        starter_code: exercise.starter_code ?? "",
        solution_code: exercise.solution_code ?? "",
        expected_output: exercise.expected_output ?? "",
        choices: jsonText(exercise.choices, []),
        test_cases: jsonText(exercise.test_cases, []),
        hidden_tests: jsonText(exercise.hidden_tests, []),
        xp_reward: num(exercise.xp_reward),
        max_attempts: num(exercise.max_attempts) || 3,
        order: num(exercise.order),
        is_active: Boolean(exercise.is_active),
        is_final_assessment: Boolean(exercise.is_final_assessment),
        created_at: now,
        updated_at: now,
        source_type: "",
        textbook_board: "",
        textbook_class: "",
        textbook_pages: "",
        textbook_topic: "",
        textbook_unit: "",
        verification_status: "",
      });
    }
    await recordStudioAudit(c, "studio.lesson_duplicated", `course:${courseId}`, {
      label: `Duplicated lesson "${source.title}"`, course_id: courseId, lesson_id: newLessonId,
      target_type: "lesson", target_id: newLessonId, fields: ["duplicated"],
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findLesson(bundle!, newLessonId), 201);
  });

  admin.post("/course-studio/:id/lessons/:lessonId/move/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    if (courseId == null || lessonId == null) return c.json({ detail: "Not found." }, 404);
    const lessonRows: Row[] = await (sql.unsafe as any)(
      `SELECT l.* FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE l.id = $1 AND ch.course_id = $2 LIMIT 1`,
      [lessonId, courseId],
    );
    const existing = lessonRows[0];
    if (!existing) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    let targetChapter = num(existing.chapter_id);
    if (body.chapter !== undefined && body.chapter !== null) {
      const requested = parseId(body.chapter);
      if (requested == null) return c.json({ detail: "Choose a chapter for this lesson." }, 400);
      const chapterRows: Row[] = await (sql.unsafe as any)(
        `SELECT id FROM learning_chapter WHERE id = $1 AND course_id = $2 LIMIT 1`,
        [requested, courseId],
      );
      if (!chapterRows[0]) return c.json({ detail: "Chapter not found in this course." }, 400);
      targetChapter = requested;
    }
    let order: number;
    if (body.order !== undefined && body.order !== null) {
      order = num(body.order);
    } else {
      const maxOrder: Row[] = await (sql.unsafe as any)(
        `SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_lesson WHERE chapter_id = $1`,
        [targetChapter],
      );
      order = num(maxOrder[0]?.m) + 1;
    }
    const slug = targetChapter === num(existing.chapter_id)
      ? existing.slug
      : await uniqueSlug(sql, "learning_lesson", existing.slug, { column: "chapter_id", id: targetChapter }, lessonId);
    await (sql.unsafe as any)(
      `UPDATE learning_lesson SET chapter_id = $1, slug = $2, "order" = $3, updated_at = now() WHERE id = $4`,
      [targetChapter, slug, order, lessonId],
    );
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findLesson(bundle!, lessonId));
  });

  // ----------------------------- Exercises --------------------------------

  admin.post("/course-studio/:id/lessons/:lessonId/exercises/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    if (courseId == null || lessonId == null) return c.json({ detail: "Not found." }, 404);
    const lessonRows: Row[] = await (sql.unsafe as any)(
      `SELECT l.id FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE l.id = $1 AND ch.course_id = $2 LIMIT 1`,
      [lessonId, courseId],
    );
    if (!lessonRows[0]) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const title = String(body.title ?? "").trim() || "Untitled exercise";
    const maxOrder: Row[] = await (sql.unsafe as any)(
      `SELECT COALESCE(MAX("order"), 0)::int AS m FROM learning_exercise WHERE lesson_id = $1`,
      [lessonId],
    );
    const now = new Date();
    const row: Row = {
      lesson_id: lessonId,
      title,
      slug: await uniqueSlug(sql, "learning_exercise", body.slug || title, { column: "lesson_id", id: lessonId }),
      exercise_type: String(body.exercise_type ?? "code"),
      instructions: String(body.instructions ?? ""),
      context: String(body.context ?? ""),
      constraints: String(body.constraints ?? ""),
      expected_behavior: String(body.expected_behavior ?? ""),
      explain: String(body.explain ?? ""),
      difficulty: String(body.difficulty ?? "beginner"),
      language: String(body.language ?? "python"),
      starter_code: String(body.starter_code ?? ""),
      solution_code: String(body.solution_code ?? ""),
      expected_output: String(body.expected_output ?? ""),
      choices: jsonText(Array.isArray(body.choices) ? body.choices : [], []),
      test_cases: jsonText(Array.isArray(body.test_cases) ? body.test_cases : [], []),
      hidden_tests: jsonText(Array.isArray(body.hidden_tests) ? body.hidden_tests : [], []),
      xp_reward: body.xp_reward !== undefined && body.xp_reward !== null ? num(body.xp_reward) : 10,
      max_attempts: body.max_attempts !== undefined && body.max_attempts !== null ? num(body.max_attempts) : 3,
      order: body.order !== undefined && body.order !== null ? num(body.order) : num(maxOrder[0]?.m) + 1,
      is_active: body.is_active === undefined ? false : bool(body.is_active),
      is_final_assessment: bool(body.is_final_assessment),
      created_at: now,
      updated_at: now,
      ...NON_NULL_TEXTBOOK_DEFAULTS,
    };
    const inserted = await insertRow(sql, "learning_exercise", row);
    if (!inserted) return c.json({ detail: "Could not create the exercise." }, 500);
    await recordStudioAudit(c, "studio.exercise_created", `course:${courseId}`, {
      label: `Created exercise "${title}"`, course_id: courseId, lesson_id: lessonId, exercise_id: num(inserted.id),
      target_type: "exercise", target_id: num(inserted.id), fields: ["created"],
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findExercise(bundle!, lessonId, num(inserted.id)) ?? serializeExercise(inserted), 201);
  });

  admin.patch("/course-studio/:id/lessons/:lessonId/exercises/:exerciseId/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    const exerciseId = parseId(c.req.param("exerciseId"));
    if (courseId == null || lessonId == null || exerciseId == null) return c.json({ detail: "Not found." }, 404);
    const existingRows: Row[] = await (sql.unsafe as any)(
      `SELECT e.* FROM learning_exercise e
       JOIN learning_lesson l ON l.id = e.lesson_id
       JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE e.id = $1 AND e.lesson_id = $2 AND ch.course_id = $3 LIMIT 1`,
      [exerciseId, lessonId, courseId],
    );
    const existing = existingRows[0];
    if (!existing) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const data: Row = {};
    for (const key of EXERCISE_TEXT_FIELDS) {
      if (key in body && body[key] !== undefined) data[key] = body[key] == null ? "" : String(body[key]);
    }
    if ("title" in data && !data.title.trim()) data.title = String(existing.title);
    if ("slug" in data) {
      data.slug = await uniqueSlug(sql, "learning_exercise", data.slug || existing.slug, { column: "lesson_id", id: lessonId }, exerciseId);
    }
    for (const key of ["xp_reward", "max_attempts", "order"]) {
      if (key in body && body[key] !== undefined) data[key] = num(body[key]);
    }
    for (const key of ["is_active", "is_final_assessment"]) {
      if (key in body) data[key] = bool(body[key]);
    }
    for (const key of ["choices", "test_cases", "hidden_tests"]) {
      if (key in body) data[key] = jsonText(Array.isArray(body[key]) ? body[key] : [], []);
    }
    await updateRow(sql, "learning_exercise", exerciseId, data);
    await recordStudioAudit(c, "studio.exercise_updated", `course:${courseId}`, {
      label: `Updated exercise "${data.title ?? existing.title}"`, course_id: courseId, lesson_id: lessonId,
      exercise_id: exerciseId, target_type: "exercise", target_id: exerciseId, fields: Object.keys(data),
    });
    const bundle = await loadStudioBundle(sql, courseId);
    return c.json(findExercise(bundle!, lessonId, exerciseId));
  });

  admin.delete("/course-studio/:id/lessons/:lessonId/exercises/:exerciseId/", async (c) => {
    const sql = getSql(c.env);
    const courseId = parseId(c.req.param("id"));
    const lessonId = parseId(c.req.param("lessonId"));
    const exerciseId = parseId(c.req.param("exerciseId"));
    if (courseId == null || lessonId == null || exerciseId == null) return c.json({ detail: "Not found." }, 404);
    const owned: Row[] = await (sql.unsafe as any)(
      `SELECT e.id FROM learning_exercise e
       JOIN learning_lesson l ON l.id = e.lesson_id
       JOIN learning_chapter ch ON ch.id = l.chapter_id
       WHERE e.id = $1 AND e.lesson_id = $2 AND ch.course_id = $3 LIMIT 1`,
      [exerciseId, lessonId, courseId],
    );
    if (!owned[0]) return c.json({ detail: "Not found." }, 404);
    const attempted: Row[] = await (sql.unsafe as any)(
      `SELECT count(*)::int AS n FROM learning_exerciseattempt WHERE exercise_id = $1`,
      [exerciseId],
    );
    if (num(attempted[0]?.n) > 0) {
      return c.json({ detail: "This exercise has learner attempts and cannot be deleted." }, 400);
    }
    await sql.begin(async (tx: any) => {
      await tx`DELETE FROM learning_hint WHERE exercise_id = ${exerciseId}`;
      await tx`DELETE FROM learning_exercise WHERE id = ${exerciseId} AND lesson_id = ${lessonId}`;
    });
    await recordStudioAudit(c, "studio.exercise_deleted", `course:${courseId}`, {
      label: `Deleted exercise #${exerciseId}`, course_id: courseId, lesson_id: lessonId, exercise_id: exerciseId,
      target_type: "exercise", target_id: exerciseId, fields: ["deleted"],
    });
    return c.json({ status: "deleted", id: exerciseId });
  });

  // --------------------- Checklist & publication --------------------------

  admin.get("/course-studio/:id/checklist/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const bundle = await loadStudioBundle(sql, id);
    if (!bundle) return c.json({ detail: "Not found." }, 404);
    return c.json(buildPublishChecklist(bundle));
  });

  admin.post("/course-studio/:id/publish/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const bundle = await loadStudioBundle(sql, id);
    if (!bundle) return c.json({ detail: "Not found." }, 404);
    const checklist = buildPublishChecklist(bundle);
    const force = bool(body.force);
    const overrideReason = String(body.override_reason ?? "").trim();
    if (checklist.blocking.length > 0) {
      if (!force) {
        return c.json(
          {
            code: "publish_blocked",
            detail: "This course cannot be published until the blocking issues are fixed.",
            blocking: checklist.blocking,
            warnings: checklist.warnings,
            checklist,
          },
          400,
        );
      }
      if (!overrideReason) {
        return c.json(
          {
            code: "override_reason_required",
            detail: "An override reason is required to force publish.",
            blocking: checklist.blocking,
            warnings: checklist.warnings,
            checklist,
          },
          400,
        );
      }
    }
    await (sql.unsafe as any)(
      `UPDATE learning_course
       SET is_published = true, is_active = true, archived_at = NULL, publish_at = NULL,
           published_at = COALESCE(published_at, now()), updated_at = now()
       WHERE id = $1`,
      [id],
    );
    await recordStudioAudit(c, "studio.course_published", `course:${id}`, {
      label: `Published course "${bundle.course.title}"`, course_title: bundle.course.title, course_id: id,
      target_type: "course", target_id: id, fields: force && overrideReason ? ["published", "force-override"] : ["published"],
      ...(force && overrideReason ? { override_reason: overrideReason } : {}),
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  admin.post("/course-studio/:id/unpublish/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const rows: Row[] = await (sql.unsafe as any)(
      `UPDATE learning_course SET is_published = false, publish_at = NULL, updated_at = now()
       WHERE id = $1 RETURNING id`,
      [id],
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    await recordStudioAudit(c, "studio.course_unpublished", `course:${id}`, {
      label: "Unpublished course", course_id: id, target_type: "course", target_id: id, fields: ["unpublished"],
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  admin.post("/course-studio/:id/schedule/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const when = body.publish_at ? new Date(String(body.publish_at)) : null;
    if (!when || Number.isNaN(when.getTime())) {
      return c.json({ detail: "A valid publication date and time is required." }, 400);
    }
    const rows: Row[] = await (sql.unsafe as any)(
      `UPDATE learning_course SET publish_at = $1, is_published = false, updated_at = now()
       WHERE id = $2 RETURNING id`,
      [when, id],
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    await recordStudioAudit(c, "studio.course_scheduled", `course:${id}`, {
      label: `Scheduled course publication for ${when.toISOString()}`, course_id: id, publish_at: when.toISOString(),
      target_type: "course", target_id: id, fields: ["publish_at"],
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  admin.post("/course-studio/:id/unschedule/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const rows: Row[] = await (sql.unsafe as any)(
      `UPDATE learning_course SET publish_at = NULL, updated_at = now() WHERE id = $1 RETURNING id`,
      [id],
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    await recordStudioAudit(c, "studio.course_unscheduled", `course:${id}`, {
      label: "Cleared scheduled publication", course_id: id, target_type: "course", target_id: id, fields: ["publish_at"],
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  admin.post("/course-studio/:id/archive/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const body = await readBody(c);
    const rows: Row[] = await (sql.unsafe as any)(
      `UPDATE learning_course
       SET archived_at = now(), is_published = false, is_active = false, publish_at = NULL, updated_at = now()
       WHERE id = $1 RETURNING id`,
      [id],
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    const reason = String(body.reason ?? "").trim();
    await recordStudioAudit(c, "studio.course_archived", `course:${id}`, {
      label: reason ? `Archived course: ${reason}` : "Archived course", course_id: id,
      target_type: "course", target_id: id, fields: ["archived"], ...(reason ? { reason } : {}),
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  admin.post("/course-studio/:id/unarchive/", async (c) => {
    const sql = getSql(c.env);
    const id = parseId(c.req.param("id"));
    if (id == null) return c.json({ detail: "Not found." }, 404);
    const rows: Row[] = await (sql.unsafe as any)(
      `UPDATE learning_course SET archived_at = NULL, is_active = true, updated_at = now()
       WHERE id = $1 RETURNING id`,
      [id],
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    await recordStudioAudit(c, "studio.course_unarchived", `course:${id}`, {
      label: "Course unarchived", course_id: id, target_type: "course", target_id: id,
    });
    return c.json(await loadStudioBundle(sql, id));
  });

  // ----------------------------- Audit trail ------------------------------

  /** GET /api/admin/audit-logs/ - paginated admin/studio audit trail. */
  admin.get("/audit-logs/", async (c) => {
    const sql = getSql(c.env);
    const url = new URL(c.req.url);
    const page = Math.max(1, Math.floor(Number(url.searchParams.get("page")) || 1));
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get("page_size")) || 20)));
    const search = (url.searchParams.get("search") ?? "").trim();
    const offset = (page - 1) * pageSize;
    const params: unknown[] = [];
    let where = "";
    if (search) {
      params.push(`%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
      where = `WHERE (l.event ILIKE $1 OR l.identifier ILIKE $1 OR COALESCE(u.username, '') ILIKE $1
                      OR COALESCE(l.metadata->>'label', '') ILIKE $1 OR COALESCE(l.metadata->>'course_title', '') ILIKE $1)`;
    }
    const countRows: Row[] = await (sql.unsafe as any)(
      `SELECT count(*)::int AS n FROM learning_authenticationauditlog l
       LEFT JOIN auth_user u ON u.id = l.user_id ${where}`,
      params,
    );
    const rows: Row[] = await (sql.unsafe as any)(
      `SELECT l.*, u.username AS admin_name FROM learning_authenticationauditlog l
       LEFT JOIN auth_user u ON u.id = l.user_id ${where}
       ORDER BY l.created_at DESC, l.id DESC LIMIT ${pageSize} OFFSET ${offset}`,
      params,
    );
    const count = num(countRows[0]?.n);
    return c.json({
      count,
      next: offset + rows.length < count ? `?page=${page + 1}&page_size=${pageSize}` : null,
      previous: page > 1 ? `?page=${page - 1}&page_size=${pageSize}` : null,
      results: rows.map(serializeAuditLog),
    });
  });
}
