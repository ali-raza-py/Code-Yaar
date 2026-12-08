import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { parsePage, paginate } from "../../utils/pagination";

type Row = Record<string, any>;

const progress = new Hono<AppEnv>();

const MEANINGFUL_ACTIVITY_TYPES = [
  "lesson_completed",
  "practical_completed",
  "quiz_attempted",
  "course_started",
  "course_completed",
  "challenge_solved",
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

function dateIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
}

function pyRound(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** GET /api/enrollments/ — paginated enrollments for the signed-in user. */
progress.get("/enrollments/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_enrollment WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT e.id, e.user_id, e.course_id, e.status, e.enrolled_at,
           e.completed_at, e.last_activity_at,
           c.slug AS course_slug, c.title AS course_title,
           t.slug AS track_slug, t.title AS track_title
    FROM learning_enrollment e
    JOIN learning_course c ON c.id = e.course_id
    LEFT JOIN learning_careertrack t ON t.id = c.track_id
    WHERE e.user_id = ${userId}
    ORDER BY e.enrolled_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    course: num(r.course_id),
    course_slug: r.course_slug,
    course_title: r.course_title,
    track_slug: r.track_slug ?? null,
    track_title: r.track_title ?? null,
    status: r.status,
    enrolled_at: iso(r.enrolled_at),
    completed_at: iso(r.completed_at),
    last_activity_at: iso(r.last_activity_at),
  }));

  return c.json(paginate(c, total, results, pageQuery));
});

/** POST /api/enrollments/ — enrolls the signed-in user in a course id. */
progress.post("/enrollments/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const body = await c.req.json().catch(() => ({}));
  const courseId = Number(body.course);
  if (!Number.isInteger(courseId) || courseId <= 0) {
    return c.json({ detail: "Valid course id is required." }, 400);
  }

  const courseRows = await sql`
    SELECT id, title, slug FROM learning_course
    WHERE id = ${courseId} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Course not found." }, 404);

  const rows = await sql`
    INSERT INTO learning_enrollment (user_id, course_id, status, enrolled_at, last_activity_at)
    VALUES (${userId}, ${courseId}, 'active', now(), now())
    ON CONFLICT (user_id, course_id) DO UPDATE SET last_activity_at = now()
    RETURNING id, course_id, status, enrolled_at, completed_at, last_activity_at
  `;
  const row = rows[0];
  if (!row) return c.json({ detail: "Failed to enroll." }, 500);

  await sql`
    INSERT INTO learning_learningactivity
      (user_id, activity_type, title, status, course_id, occurred_at, activity_date)
    VALUES
      (${userId}, 'course_started', ${"Started " + String(course.title)}, 'completed', ${courseId}, now(), CURRENT_DATE)
  `.catch(() => undefined);

  return c.json(
    {
      id: num(row.id),
      course: num(row.course_id),
      course_slug: course.slug,
      course_title: course.title,
      status: row.status,
      enrolled_at: iso(row.enrolled_at),
      completed_at: iso(row.completed_at),
      last_activity_at: iso(row.last_activity_at),
    },
    201,
  );
});

/** GET /api/lesson-progress/ — paginated lesson progress for the signed-in user. */
progress.get("/lesson-progress/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_lessonprogress WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT lp.id, lp.lesson_id, lp.status, lp.time_spent_seconds,
           lp.completed_at, lp.updated_at,
           l.slug AS lesson_slug, l.title AS lesson_title,
           ch.slug AS chapter_slug, c.slug AS course_slug
    FROM learning_lessonprogress lp
    JOIN learning_lesson l ON l.id = lp.lesson_id
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    JOIN learning_course c ON c.id = ch.course_id
    WHERE lp.user_id = ${userId}
    ORDER BY lp.updated_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    lesson: num(r.lesson_id),
    lesson_slug: r.lesson_slug,
    lesson_title: r.lesson_title,
    chapter_slug: r.chapter_slug,
    course_slug: r.course_slug,
    status: r.status,
    time_spent_seconds: num(r.time_spent_seconds),
    completed_at: iso(r.completed_at),
    updated_at: iso(r.updated_at),
  }));

  return c.json(paginate(c, total, results, pageQuery));
});

/** POST /api/lesson-progress/ — upsert lesson progress / time spent. */
progress.post("/lesson-progress/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const body = await c.req.json().catch(() => ({}));
  const lessonId = Number(body.lesson);
  if (!Number.isInteger(lessonId) || lessonId <= 0) {
    return c.json({ detail: "Valid lesson id is required." }, 400);
  }
  const statusVal =
    typeof body.status === "string" &&
    ["not_started", "in_progress", "completed", "mastered"].includes(body.status)
      ? body.status
      : "in_progress";
  const timeSpent = Math.max(0, Math.floor(num(body.time_spent_seconds)));

  const rows = await sql`
    INSERT INTO learning_lessonprogress
      (user_id, lesson_id, status, time_spent_seconds, completed_at, updated_at)
    VALUES
      (${userId}, ${lessonId}, ${statusVal}, ${timeSpent},
       ${statusVal === "completed" || statusVal === "mastered" ? sql`now()` : null},
       now())
    ON CONFLICT (user_id, lesson_id) DO UPDATE SET
      status = EXCLUDED.status,
      time_spent_seconds = GREATEST(learning_lessonprogress.time_spent_seconds, EXCLUDED.time_spent_seconds),
      completed_at = COALESCE(learning_lessonprogress.completed_at, EXCLUDED.completed_at),
      updated_at = now()
    RETURNING id, lesson_id, status, time_spent_seconds, completed_at, updated_at
  `;
  const row = rows[0];
  if (!row) return c.json({ detail: "Failed to save progress." }, 500);
  return c.json(
    {
      id: num(row.id),
      lesson: num(row.lesson_id),
      status: row.status,
      time_spent_seconds: num(row.time_spent_seconds),
      completed_at: iso(row.completed_at),
      updated_at: iso(row.updated_at),
    },
    201,
  );
});

/** GET /api/attempts/ — paginated exercise attempts for the signed-in user. */
progress.get("/attempts/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_exerciseattempt WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT ea.id, ea.exercise_id, ea.submitted_code, ea.selected_choice,
           ea.status, ea.output, ea.error_message, ea.xp_awarded,
           ea.execution_time_ms, ea.created_at,
           e.title AS exercise_title, e.exercise_type
    FROM learning_exerciseattempt ea
    JOIN learning_exercise e ON e.id = ea.exercise_id
    WHERE ea.user_id = ${userId}
    ORDER BY ea.created_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    exercise: num(r.exercise_id),
    exercise_title: r.exercise_title,
    exercise_type: r.exercise_type,
    submitted_code: r.submitted_code ?? "",
    selected_choice: r.selected_choice ?? "",
    status: r.status,
    output: r.output ?? "",
    error_message: r.error_message ?? "",
    xp_awarded: num(r.xp_awarded),
    execution_time_ms: r.execution_time_ms != null ? num(r.execution_time_ms) : null,
    created_at: iso(r.created_at),
  }));

  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/xp/ — paginated XP transactions for the signed-in user. */
progress.get("/xp/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const pageQuery = parsePage(c);
  const { pageSize, offset } = pageQuery;

  const countRows = await sql`
    SELECT count(*)::int AS total FROM learning_xptransaction WHERE user_id = ${userId}
  `;
  const total = num(countRows[0]?.total);

  const rows = await sql`
    SELECT id, amount, source_type, source_id, description, created_at
    FROM learning_xptransaction
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  const results = rows.map((r: Row) => ({
    id: num(r.id),
    amount: num(r.amount),
    source_type: r.source_type,
    source_id: r.source_id != null ? num(r.source_id) : null,
    description: r.description ?? "",
    created_at: iso(r.created_at),
  }));

  return c.json(paginate(c, total, results, pageQuery));
});

/** GET /api/progress/ — full learner analytics dashboard matching Django's progress_dashboard_view. */
progress.get("/progress/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));

  const typeFilter = c.req.query("type")?.trim() || null;
  const fromFilter = c.req.query("from")?.trim() || null;
  const toFilter = c.req.query("to")?.trim() || null;

  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const startYear = new Date(today);
  startYear.setUTCDate(startYear.getUTCDate() - 364);
  const startYearStr = startYear.toISOString().slice(0, 10);
  const weekAgo = new Date(today);
  weekAgo.setUTCDate(weekAgo.getUTCDate() - 6);
  const weekAgoStr = weekAgo.toISOString().slice(0, 10);

  const [
    profileRows,
    courseRows,
    practicalTotalRows,
    practicalDoneRows,
    assessmentRows,
    learningTimeRows,
    activityRows,
    contributionRows,
    subjectRows,
    classRows,
  ] = await Promise.all([
    sql`
      SELECT streak_days, longest_streak
      FROM learning_userprofile
      WHERE user_id = ${userId}
      LIMIT 1
    `,
    sql`
      SELECT e.course_id, e.status, e.last_activity_at,
             c.slug, c.title,
             COUNT(DISTINCT l.id) FILTER (WHERE ch.is_active = true AND l.is_active = true)::int AS total_lessons,
             COUNT(DISTINCT lp.lesson_id) FILTER (
               WHERE ch.is_active = true AND l.is_active = true
                 AND lp.user_id = ${userId}
                 AND lp.status IN ('completed', 'mastered')
             )::int AS completed_lessons
      FROM learning_enrollment e
      JOIN learning_course c ON c.id = e.course_id
      LEFT JOIN learning_chapter ch ON ch.course_id = c.id
      LEFT JOIN learning_lesson l ON l.chapter_id = ch.id
      LEFT JOIN learning_lessonprogress lp ON lp.lesson_id = l.id AND lp.user_id = ${userId}
      WHERE e.user_id = ${userId}
      GROUP BY e.id, e.course_id, e.status, e.last_activity_at, c.slug, c.title
      ORDER BY e.enrolled_at DESC
    `,
    sql`
      SELECT count(*)::int AS total
      FROM learning_practical p
      JOIN learning_practicalclass pc ON pc.id = p.practical_class_id
      JOIN learning_practicalsubject ps ON ps.id = p.subject_id
      WHERE pc.is_active = true AND pc.is_published = true
        AND ps.is_active = true AND p.is_active = true AND p.is_published = true
    `,
    sql`
      SELECT count(*)::int AS completed
      FROM learning_practicalprogress pp
      JOIN learning_practical p ON p.id = pp.practical_id
      JOIN learning_practicalclass pc ON pc.id = p.practical_class_id
      JOIN learning_practicalsubject ps ON ps.id = p.subject_id
      WHERE pp.user_id = ${userId} AND pp.completed_at IS NOT NULL
        AND pc.is_active = true AND pc.is_published = true
        AND ps.is_active = true AND p.is_active = true AND p.is_published = true
    `,
    sql`
      SELECT ea.status, ea.created_at
      FROM learning_exerciseattempt ea
      JOIN learning_exercise ex ON ex.id = ea.exercise_id
      JOIN learning_lesson l ON l.id = ex.lesson_id
      JOIN learning_chapter ch ON ch.id = l.chapter_id
      WHERE ea.user_id = ${userId}
        AND ex.is_final_assessment = true
        AND ex.is_active = true AND l.is_active = true AND ch.is_active = true
      ORDER BY ea.created_at ASC
    `,
    sql`
      SELECT COALESCE(SUM(time_spent_seconds), 0)::int AS total_seconds
      FROM learning_lessonprogress
      WHERE user_id = ${userId}
    `,
    sql`
      SELECT la.id, la.activity_type, la.title, la.status, la.occurred_at, la.activity_date,
             c.title AS course_title,
             lc.title AS lesson_course_title,
             ps.title AS practical_subject_title
      FROM learning_learningactivity la
      LEFT JOIN learning_course c ON c.id = la.course_id
      LEFT JOIN learning_lesson l ON l.id = la.lesson_id
      LEFT JOIN learning_chapter ch ON ch.id = l.chapter_id
      LEFT JOIN learning_course lc ON lc.id = ch.course_id
      LEFT JOIN learning_practical p ON p.id = la.practical_id
      LEFT JOIN learning_practicalsubject ps ON ps.id = p.subject_id
      WHERE la.user_id = ${userId}
        AND la.activity_type IN ${sql(MEANINGFUL_ACTIVITY_TYPES)}
        AND (${typeFilter}::text IS NULL OR la.activity_type = ${typeFilter})
        AND (${fromFilter}::date IS NULL OR la.activity_date >= ${fromFilter}::date)
        AND (${toFilter}::date IS NULL OR la.activity_date <= ${toFilter}::date)
      ORDER BY la.occurred_at DESC
      LIMIT 30
    `,
    sql`
      SELECT activity_date, activity_type, count(*)::int AS count
      FROM learning_learningactivity
      WHERE user_id = ${userId}
        AND activity_type IN ${sql(MEANINGFUL_ACTIVITY_TYPES)}
        AND activity_date >= ${startYearStr}::date
        AND activity_date <= ${todayStr}::date
      GROUP BY activity_date, activity_type
    `,
    sql`
      SELECT ps.id, ps.title, pc.title AS class_title,
             COUNT(DISTINCT p.id) FILTER (WHERE p.is_active = true AND p.is_published = true)::int AS total,
             COUNT(DISTINCT pp.practical_id) FILTER (
               WHERE p.is_active = true AND p.is_published = true
                 AND pp.user_id = ${userId} AND pp.completed_at IS NOT NULL
             )::int AS completed
      FROM learning_practicalsubject ps
      JOIN learning_practicalclass pc ON pc.id = ps.practical_class_id
      LEFT JOIN learning_practical p ON p.subject_id = ps.id
      LEFT JOIN learning_practicalprogress pp ON pp.practical_id = p.id AND pp.user_id = ${userId}
      WHERE pc.is_active = true AND pc.is_published = true AND ps.is_active = true
      GROUP BY ps.id, ps.title, pc.title
    `,
    sql`
      SELECT pc.id, pc.title,
             COUNT(DISTINCT p.id) FILTER (
               WHERE p.is_active = true AND p.is_published = true AND ps.is_active = true
             )::int AS total,
             COUNT(DISTINCT pp.practical_id) FILTER (
               WHERE p.is_active = true AND p.is_published = true AND ps.is_active = true
                 AND pp.user_id = ${userId} AND pp.completed_at IS NOT NULL
             )::int AS completed
      FROM learning_practicalclass pc
      LEFT JOIN learning_practical p ON p.practical_class_id = pc.id
      LEFT JOIN learning_practicalsubject ps ON ps.id = p.subject_id
      LEFT JOIN learning_practicalprogress pp ON pp.practical_id = p.id AND pp.user_id = ${userId}
      WHERE pc.is_active = true AND pc.is_published = true
      GROUP BY pc.id, pc.title
    `,
  ]);

  const courses = courseRows.map((e: Row) => {
    const total = num(e.total_lessons);
    const completed = num(e.completed_lessons);
    return {
      id: num(e.course_id),
      slug: e.slug,
      title: e.title,
      status: e.status,
      total_lessons: total,
      completed_lessons: completed,
      remaining_lessons: Math.max(total - completed, 0),
      total_practicals: null,
      completed_practicals: null,
      progress_percentage: total ? pyRound((completed / total) * 100) : 0,
      last_accessed_at: iso(e.last_activity_at),
    };
  });

  const totalLessons = courses.reduce((acc, item) => acc + item.total_lessons, 0);
  const lessonsCompleted = courses.reduce((acc, item) => acc + item.completed_lessons, 0);
  const practicalTotal = num(practicalTotalRows[0]?.total);
  const practicalCompleted = num(practicalDoneRows[0]?.completed);

  const assessmentTotal = assessmentRows.length;
  const assessmentPassed = assessmentRows.filter((r: Row) => r.status === "correct").length;
  const assessmentAverage = assessmentTotal
    ? pyRound((assessmentPassed / assessmentTotal) * 100)
    : 0;

  const contribMap = new Map<
    string,
    {
      lessons_completed: number;
      practicals_completed: number;
      quizzes_completed: number;
      total_activities: number;
    }
  >();
  let lessonRecent = 0;
  for (const row of contributionRows) {
    const dayKey = dateIso(row.activity_date);
    const entry = contribMap.get(dayKey) ?? {
      lessons_completed: 0,
      practicals_completed: 0,
      quizzes_completed: 0,
      total_activities: 0,
    };
    const count = num(row.count);
    if (row.activity_type === "lesson_completed") {
      entry.lessons_completed = count;
      if (dayKey >= weekAgoStr) lessonRecent += count;
    } else if (row.activity_type === "practical_completed") {
      entry.practicals_completed = count;
    } else if (row.activity_type === "quiz_attempted") {
      entry.quizzes_completed = count;
    }
    entry.total_activities += count;
    contribMap.set(dayKey, entry);
  }

  const weeklyActivity: { date: string; count: number }[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - offset);
    const key = d.toISOString().slice(0, 10);
    weeklyActivity.push({
      date: key,
      count: contribMap.get(key)?.total_activities ?? 0,
    });
  }

  const contributionData: Array<{
    date: string;
    lessons_completed: number;
    practicals_completed: number;
    quizzes_completed: number;
    total_activities: number;
    intensity: number;
  }> = [];
  const activeDates: string[] = [];
  let totalLearningActivities = 0;
  let activeLearningDays = 0;

  for (let offset = 364; offset >= 0; offset -= 1) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - offset);
    const key = d.toISOString().slice(0, 10);
    const day = contribMap.get(key) ?? {
      lessons_completed: 0,
      practicals_completed: 0,
      quizzes_completed: 0,
      total_activities: 0,
    };
    const total = day.total_activities;
    const intensity =
      total === 0 ? 0 : total === 1 ? 1 : total === 2 ? 2 : total <= 4 ? 3 : 4;
    if (total > 0) {
      activeDates.push(key);
      activeLearningDays += 1;
      totalLearningActivities += total;
    }
    contributionData.push({
      date: key,
      ...day,
      intensity,
    });
  }

  const insights = [
    `You completed ${lessonRecent} lesson${lessonRecent !== 1 ? "s" : ""} this week.`,
    `You have ${Math.max(practicalTotal - practicalCompleted, 0)} practicals remaining.`,
  ];
  if (assessmentTotal) {
    insights.push(`Your assessment average is ${assessmentAverage}%.`);
  }
  if (!lessonRecent) {
    insights.push("You have not completed a lesson recently.");
  }

  return c.json({
    overview: {
      overall_percentage: totalLessons ? pyRound((lessonsCompleted / totalLessons) * 100) : 0,
      total_courses: courses.length,
      completed_courses: courses.filter((item) => item.status === "completed").length,
      in_progress_courses: courses.filter((item) => item.status === "active").length,
      lessons_completed: lessonsCompleted,
      lessons_total: totalLessons,
      practicals_completed: practicalCompleted,
      practicals_total: practicalTotal,
      quizzes_attempted: assessmentTotal,
      average_quiz_score: assessmentAverage,
      highest_quiz_score: assessmentPassed ? 100 : 0,
      learning_time_seconds: num(learningTimeRows[0]?.total_seconds),
      current_streak: num(profileRows[0]?.streak_days),
      longest_streak: num(profileRows[0]?.longest_streak),
    },
    courses,
    subjects: subjectRows.map((s: Row) => {
      const total = num(s.total);
      const completed = num(s.completed);
      return {
        id: num(s.id),
        title: s.title,
        class_title: s.class_title,
        total,
        completed,
        percentage: total ? pyRound((completed / total) * 100) : 0,
      };
    }),
    classes: classRows.map((cl: Row) => {
      const total = num(cl.total);
      const completed = num(cl.completed);
      return {
        id: num(cl.id),
        title: cl.title,
        total,
        completed,
        percentage: total ? pyRound((completed / total) * 100) : 0,
      };
    }),
    weekly_activity: weeklyActivity,
    quiz_performance: assessmentRows.slice(0, 30).map((item: Row) => ({
      date: dateIso(item.created_at),
      score: item.status === "correct" ? 100 : 0,
    })),
    active_dates: activeDates,
    contribution_data: contributionData,
    total_learning_activities: totalLearningActivities,
    active_learning_days: activeLearningDays,
    activities: activityRows.map((a: Row) => ({
      id: num(a.id),
      type: a.activity_type,
      title: a.title,
      status: a.status,
      associated_title:
        a.course_title ?? a.lesson_course_title ?? a.practical_subject_title ?? null,
      date: iso(a.occurred_at),
      activity_date: dateIso(a.activity_date),
    })),
    insights,
  });
});

export default progress;
