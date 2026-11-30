import type { Sql } from "../../database/client";
import type { Env } from "../../types";
import {
  asBoolean,
  asInt,
  asJsonArray,
  asText,
  isoOrNull,
  mediaUrl,
} from "../../utils/format";

/** Python's round(): half-way values go to the nearest even integer. */
export function pyRound(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

export function baseUrl(env: Env, requestUrl: string): string {
  return (env.BACKEND_URL ?? new URL(requestUrl).origin).replace(/\/+$/, "");
}

export function siteUrl(env: Env): string {
  return (env.SITE_URL ?? "https://codeyaar.tech").replace(/\/+$/, "");
}

export interface CourseStats {
  chapters: number;
  lessons: number;
  exercises: number;
  lessonsAll: number;
  xp: number;
  minutes: number;
}

const EMPTY_STATS: CourseStats = {
  chapters: 0,
  lessons: 0,
  exercises: 0,
  lessonsAll: 0,
  xp: 0,
  minutes: 0,
};

/**
 * Content counters for a set of courses in three grouped queries.
 * Mirrors CourseQuerySet.with_catalogue_stats().
 */
export async function loadCourseStats(
  sql: Sql,
  courseIds: number[],
): Promise<Map<number, CourseStats>> {
  const result = new Map<number, CourseStats>();
  if (courseIds.length === 0) return result;

  const [chapterRows, lessonRows, exerciseRows] = await Promise.all([
    sql.unsafe<{ course_id: number; n: number }[]>(
      `SELECT ch.course_id, COUNT(*)::int AS n
         FROM learning_chapter ch
        WHERE ch.course_id = ANY($1::int[]) AND ch.is_active
        GROUP BY ch.course_id`,
      [courseIds],
    ),
    sql.unsafe<
      { course_id: number; n: number; n_all: number; xp: number; minutes: number }[]
    >(
      `SELECT ch.course_id,
              COUNT(*) FILTER (WHERE ch.is_active AND l.is_active)::int AS n,
              COUNT(*)::int AS n_all,
              COALESCE(SUM(l.xp_reward) FILTER (WHERE ch.is_active AND l.is_active), 0)::int AS xp,
              COALESCE(SUM(l.duration_minutes) FILTER (WHERE ch.is_active AND l.is_active), 0)::int AS minutes
         FROM learning_lesson l
         JOIN learning_chapter ch ON ch.id = l.chapter_id
        WHERE ch.course_id = ANY($1::int[])
        GROUP BY ch.course_id`,
      [courseIds],
    ),
    sql.unsafe<{ course_id: number; n: number; xp: number }[]>(
      `SELECT ch.course_id,
              COUNT(*)::int AS n,
              COALESCE(SUM(e.xp_reward), 0)::int AS xp
         FROM learning_exercise e
         JOIN learning_lesson l ON l.id = e.lesson_id
         JOIN learning_chapter ch ON ch.id = l.chapter_id
        WHERE ch.course_id = ANY($1::int[]) AND ch.is_active AND l.is_active AND e.is_active
        GROUP BY ch.course_id`,
      [courseIds],
    ),
  ]);

  for (const id of courseIds) result.set(id, { ...EMPTY_STATS });
  for (const row of chapterRows) {
    const stats = result.get(asInt(row.course_id));
    if (stats) stats.chapters = asInt(row.n);
  }
  for (const row of lessonRows) {
    const stats = result.get(asInt(row.course_id));
    if (!stats) continue;
    stats.lessons = asInt(row.n);
    stats.lessonsAll = asInt(row.n_all);
    stats.xp = asInt(row.xp);
    stats.minutes = asInt(row.minutes);
  }
  for (const row of exerciseRows) {
    const stats = result.get(asInt(row.course_id));
    if (!stats) continue;
    stats.exercises = asInt(row.n);
    stats.xp += asInt(row.xp);
  }
  return result;
}

export interface CourseUserState {
  enrollmentId: number | null;
  status: string | null;
  completed: number;
}

/** The viewer's enrollment status and completed-lesson count per course. */
export async function loadCourseUserState(
  sql: Sql,
  userId: number | null,
  courseIds: number[],
): Promise<Map<number, CourseUserState>> {
  const result = new Map<number, CourseUserState>();
  for (const id of courseIds) {
    result.set(id, { enrollmentId: null, status: null, completed: 0 });
  }
  if (!userId || courseIds.length === 0) return result;

  const [enrollments, completed] = await Promise.all([
    sql.unsafe<{ course_id: number; id: number; status: string }[]>(
      `SELECT course_id, id, status
         FROM learning_enrollment
        WHERE user_id = $1 AND course_id = ANY($2::int[])`,
      [userId, courseIds],
    ),
    sql.unsafe<{ course_id: number; n: number }[]>(
      `SELECT ch.course_id, COUNT(*)::int AS n
         FROM learning_lessonprogress lp
         JOIN learning_lesson l ON l.id = lp.lesson_id
         JOIN learning_chapter ch ON ch.id = l.chapter_id
        WHERE lp.user_id = $1
          AND lp.status IN ('completed', 'mastered')
          AND ch.is_active AND l.is_active
          AND ch.course_id = ANY($2::int[])
        GROUP BY ch.course_id`,
      [userId, courseIds],
    ),
  ]);

  for (const row of enrollments) {
    const state = result.get(asInt(row.course_id));
    if (!state) continue;
    state.enrollmentId = asInt(row.id);
    state.status = asText(row.status);
  }
  for (const row of completed) {
    const state = result.get(asInt(row.course_id));
    if (state) state.completed = asInt(row.n);
  }
  return result;
}

export interface CourseRow extends Record<string, unknown> {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  thumbnail: string;
  track_id: number;
  track_title: string;
  academic_class: string;
  difficulty: string;
  language: string;
  instructor: string;
  prerequisites: string;
  learning_objectives: unknown;
  is_free: boolean;
  manual_estimated_hours: number;
}

export function estimateHours(row: CourseRow, stats: CourseStats): number {
  const manual = asInt(row.manual_estimated_hours);
  if (manual) return manual;
  return Math.max(1, pyRound(stats.minutes / 60));
}

export function courseListDto(
  row: CourseRow,
  stats: CourseStats,
  state: CourseUserState,
  base: string,
): Record<string, unknown> {
  const total = stats.lessons;
  const progress = total ? pyRound((state.completed / total) * 100) : 0;
  return {
    id: asInt(row.id),
    slug: asText(row.slug),
    title: asText(row.title),
    subtitle: asText(row.subtitle),
    description: asText(row.description),
    thumbnail: asText(row.thumbnail),
    track: asInt(row.track_id),
    track_title: asText(row.track_title),
    academic_class: asText(row.academic_class),
    difficulty: asText(row.difficulty),
    language: asText(row.language),
    estimated_hours: estimateHours(row, stats),
    total_xp: stats.xp,
    chapter_count: stats.chapters,
    lesson_count: stats.lessons,
    exercise_count: stats.exercises,
    is_free: asBoolean(row.is_free),
    enrolled: Boolean(state.status),
    progress_percentage: progress,
  };
}

export function courseDetailDto(
  row: CourseRow,
  stats: CourseStats,
  state: CourseUserState,
  base: string,
): Record<string, unknown> {
  const total = stats.lessonsAll;
  return {
    ...courseListDto(row, stats, state, base),
    instructor: asText(row.instructor),
    prerequisites: asText(row.prerequisites),
    learning_objectives: asJsonArray<string>(row.learning_objectives),
    enrollment_id: state.enrollmentId,
    progress_percentage: total
      ? pyRound((state.completed / total) * 100)
      : 0,
  };
}

export interface LessonRow extends Record<string, unknown> {
  id: number;
  title: string;
  slug: string;
  content_type: string;
  order: number;
  duration_minutes: number;
  xp_reward: number;
  is_active: boolean;
}

/**
 * Lesson summary fields used in course maps, chapter lists and resume cards.
 * `exerciseCount` and `progressStatus` come from the caller's batched maps.
 */
export function lessonListDto(
  row: LessonRow,
  exerciseCount: number,
  progressStatus: string,
): Record<string, unknown> {
  return {
    id: asInt(row.id),
    title: asText(row.title),
    slug: asText(row.slug),
    content_type: asText(row.content_type),
    order: asInt(row.order),
    duration_minutes: asInt(row.duration_minutes),
    xp_reward: asInt(row.xp_reward),
    exercise_count: exerciseCount,
    progress_status: progressStatus,
  };
}

export function requestPage(url: string): { page: number; pageSize: number; offset: number } {
  const params = new URL(url).searchParams;
  const rawPage = Number(params.get("page") ?? "1");
  const rawSize = Number(params.get("page_size") ?? "100");
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.min(Math.floor(rawSize), 500) : 100;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function paginated<T>(
  url: string,
  total: number,
  results: T[],
  page: number,
  pageSize: number,
): Record<string, unknown> {
  const link = (target: number): string => {
    const next = new URL(url);
    next.searchParams.set("page", String(target));
    if (pageSize !== 100) next.searchParams.set("page_size", String(pageSize));
    return next.toString();
  };
  return {
    count: total,
    next: page * pageSize < total ? link(page + 1) : null,
    previous: page > 1 ? link(page - 1) : null,
    results,
  };
}

/** Media URL helper bound to the current request. */
export function assetUrl(value: unknown, env: Env, requestUrl: string): string | null {
  return mediaUrl(value, baseUrl(env, requestUrl));
}

export { isoOrNull };
