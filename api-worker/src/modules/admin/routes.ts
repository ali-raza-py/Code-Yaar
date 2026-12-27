import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAdmin } from "../../middleware/auth";
import { sendEmail } from "../auth/email";
import { registerCrudRoutes } from "./crud";
import { parsePage, paginate } from "../../utils/pagination";
import { competitionStatus } from "../community/routes";

type Row = Record<string, any>;

const admin = new Hono<AppEnv>();

admin.use("*", requireAdmin);

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toCsv(headers: string[], rows: Record<string, unknown>[]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvCell(row[h])).join(","));
  }
  return lines.join("\r\n");
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

/** GET /api/admin/dashboard/stats/ */
admin.get("/dashboard/stats/", async (c) => {
  const sql = getSql(c.env);
  const [
    studentRows,
    courseRows,
    trackRows,
    enrollmentRows,
    assessmentRows,
    challengeRows,
    lessonRows,
    pendingRegRows,
    certRows,
    compRows,
  ] = await Promise.all([
    sql`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE last_active_at >= now() - interval '7 days')::int AS active
      FROM learning_userprofile WHERE role = 'student'
    `,
    sql`
      SELECT
        count(*) FILTER (WHERE is_active = true)::int AS total,
        count(*) FILTER (WHERE is_active = true AND is_published = true)::int AS published,
        count(*) FILTER (WHERE publish_at IS NOT NULL AND is_published = false)::int AS scheduled,
        count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived
      FROM learning_course
    `,
    sql`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE is_published = true)::int AS published
      FROM learning_careertrack
    `,
    sql`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE status = 'active')::int AS active,
        count(*) FILTER (WHERE status = 'completed')::int AS completed
      FROM learning_enrollment
    `,
    sql`
      SELECT count(*)::int AS total
      FROM learning_exercise WHERE is_final_assessment = true AND is_active = true
    `,
    sql`SELECT count(*)::int AS total FROM learning_challenge WHERE is_active = true`,
    sql`SELECT count(*)::int AS total FROM learning_lesson WHERE is_active = true`,
    sql`
      SELECT count(*)::int AS total
      FROM learning_competitionregistration WHERE registration_status = 'pending'
    `,
    sql`SELECT count(*)::int AS total FROM learning_usercertification`,
    sql`SELECT count(*)::int AS total FROM learning_competition WHERE is_published = true`,
  ]);

  return c.json({
    totalStudents: num(studentRows[0]?.total),
    activeStudents: num(studentRows[0]?.active),
    totalCourses: num(courseRows[0]?.total),
    publishedCourses: num(courseRows[0]?.published),
    totalTracks: num(trackRows[0]?.total),
    publishedTracks: num(trackRows[0]?.published),
    totalEnrollments: num(enrollmentRows[0]?.total),
    activeEnrollments: num(enrollmentRows[0]?.active),
    completedCourses: num(enrollmentRows[0]?.completed),
    totalAssessments: num(assessmentRows[0]?.total),
    totalChallenges: num(challengeRows[0]?.total),
    totalLessons: num(lessonRows[0]?.total),
    pendingRegistrations: num(pendingRegRows[0]?.total),
    scheduledCourses: num(courseRows[0]?.scheduled),
    archivedCourses: num(courseRows[0]?.archived),
    certificatesIssued: num(certRows[0]?.total),
    activeCompetitions: num(compRows[0]?.total),
  });
});

/** GET /api/admin/dashboard/recent-activity/ */
admin.get("/dashboard/recent-activity/", async (c) => {
  const sql = getSql(c.env);
  const rawLimit = Number(c.req.query("limit") ?? "20");
  if (!Number.isFinite(rawLimit) || rawLimit < 1) {
    return c.json({ detail: "limit must be a positive integer." }, 400);
  }
  const limit = Math.min(Math.floor(rawLimit), 100);

  const rows = await sql`
    SELECT l.id, l.event, l.identifier, l.metadata, l.created_at, u.username
    FROM learning_authenticationauditlog l
    LEFT JOIN auth_user u ON u.id = l.user_id
    ORDER BY l.created_at DESC
    LIMIT ${limit}
  `;

  return c.json(
    rows.map((r: Row) => ({
      id: String(r.id),
      action: r.event,
      admin: r.username ?? "System",
      target: r.identifier ?? "",
      timestamp: iso(r.created_at),
      metadata: r.metadata ?? {},
    })),
  );
});

/** GET /api/admin/dashboard/top-courses/ */
admin.get("/dashboard/top-courses/", async (c) => {
  const sql = getSql(c.env);
  const rawLimit = Number(c.req.query("limit") ?? "10");
  if (!Number.isFinite(rawLimit) || rawLimit < 1) {
    return c.json({ detail: "limit must be a positive integer." }, 400);
  }
  const limit = Math.min(Math.floor(rawLimit), 100);

  const rows = await sql`
    SELECT c.id, c.title, c.slug, t.title AS track_title,
           COUNT(DISTINCT e.id)::int AS enrollment_count,
           COUNT(DISTINCT e.id) FILTER (WHERE e.status = 'completed')::int AS completed_count,
           COUNT(DISTINCT l.id) FILTER (WHERE ch.is_active = true AND l.is_active = true)::int AS total_lessons,
           COUNT(DISTINCT lp.id) FILTER (
             WHERE ch.is_active = true AND l.is_active = true AND lp.status = 'completed'
           )::int AS completed_lessons
    FROM learning_course c
    LEFT JOIN learning_careertrack t ON t.id = c.track_id
    LEFT JOIN learning_enrollment e ON e.course_id = c.id
    LEFT JOIN learning_chapter ch ON ch.course_id = c.id
    LEFT JOIN learning_lesson l ON l.chapter_id = ch.id
    LEFT JOIN learning_lessonprogress lp ON lp.lesson_id = l.id
    WHERE c.is_active = true
    GROUP BY c.id, t.title
    ORDER BY enrollment_count DESC
    LIMIT ${limit}
  `;

  return c.json(
    rows.map((r: Row) => {
      const totalLessons = num(r.total_lessons);
      const completedLessons = totalLessons > 0 ? num(r.completed_lessons) : 0;
      const completionRate =
        totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 100) : 0;
      return {
        id: num(r.id),
        title: r.title,
        slug: r.slug,
        track_title: r.track_title ?? null,
        enrollments: num(r.enrollment_count),
        completed: num(r.completed_count),
        completion_rate: completionRate,
      };
    }),
  );
});

// ─── Analytics & CSV Export ─────────────────────────────────────────────────

/** GET /api/admin/analytics/overview/ */
admin.get("/analytics/overview/", async (c) => {
  const sql = getSql(c.env);
  const days = Math.min(Math.max(Number(c.req.query("days") ?? "30") || 30, 1), 365);

  const [signupSeries, enrollmentSeries, completionSeries, summaryRows] =
    await Promise.all([
      sql`
        SELECT date_trunc('day', date_joined)::date::text AS date, count(*)::int AS count
        FROM auth_user
        WHERE date_joined >= now() - ${days} * interval '1 day'
        GROUP BY 1 ORDER BY 1 ASC
      `,
      sql`
        SELECT date_trunc('day', enrolled_at)::date::text AS date, count(*)::int AS count
        FROM learning_enrollment
        WHERE enrolled_at >= now() - ${days} * interval '1 day'
        GROUP BY 1 ORDER BY 1 ASC
      `,
      sql`
        SELECT date_trunc('day', completed_at)::date::text AS date, count(*)::int AS count
        FROM learning_enrollment
        WHERE completed_at IS NOT NULL
          AND completed_at >= now() - ${days} * interval '1 day'
        GROUP BY 1 ORDER BY 1 ASC
      `,
      sql`
        SELECT
          (SELECT count(*)::int FROM auth_user) AS total_users,
          (SELECT count(*)::int FROM learning_enrollment) AS total_enrollments,
          (SELECT count(*)::int FROM learning_enrollment WHERE status = 'completed') AS total_completions,
          (SELECT count(*)::int FROM learning_exerciseattempt) AS total_attempts,
          (SELECT count(*)::int FROM certificates_certificate WHERE status = 'active') AS total_certificates
      `,
    ]);

  return c.json({
    range_days: days,
    summary: summaryRows[0] ?? {},
    series: {
      signups: signupSeries,
      enrollments: enrollmentSeries,
      completions: completionSeries,
    },
  });
});

/** GET /api/admin/analytics/export/?report=... */
admin.get("/analytics/export/", async (c) => {
  const sql = getSql(c.env);
  const report = (c.req.query("report") ?? "").trim();
  const available = [
    "registrations",
    "enrollments",
    "completions",
    "exercise_submissions",
    "certificates",
    "competition_registrations",
  ];
  if (!available.includes(report)) {
    return c.json({ detail: `Unknown report "${report}".`, available }, 400);
  }

  let headers: string[] = [];
  let rows: Record<string, unknown>[] = [];

  if (report === "registrations") {
    headers = ["name", "email", "role", "joined_at", "active"];
    const data = await sql`
      SELECT u.username, u.first_name, u.last_name, u.email, u.date_joined, u.is_active, p.role
      FROM auth_user u
      LEFT JOIN learning_userprofile p ON p.user_id = u.id
      ORDER BY u.date_joined ASC
    `;
    rows = data.map((u: Row) => ({
      name: `${u.first_name ?? ""} ${u.last_name ?? ""}`.trim() || u.username,
      email: u.email,
      role: u.role ?? "student",
      joined_at: iso(u.date_joined),
      active: u.is_active ? "yes" : "no",
    }));
  } else if (report === "enrollments") {
    headers = ["student", "course", "status", "enrolled_at", "completed_at"];
    const data = await sql`
      SELECT u.username AS student, co.title AS course, e.status, e.enrolled_at, e.completed_at
      FROM learning_enrollment e
      JOIN auth_user u ON u.id = e.user_id
      JOIN learning_course co ON co.id = e.course_id
      ORDER BY e.enrolled_at ASC
    `;
    rows = data.map((e: Row) => ({
      student: e.student,
      course: e.course,
      status: e.status,
      enrolled_at: iso(e.enrolled_at),
      completed_at: iso(e.completed_at) ?? "",
    }));
  } else if (report === "completions") {
    headers = ["student", "course", "completed_at"];
    const data = await sql`
      SELECT u.username AS student, co.title AS course, e.completed_at
      FROM learning_enrollment e
      JOIN auth_user u ON u.id = e.user_id
      JOIN learning_course co ON co.id = e.course_id
      WHERE e.status = 'completed'
      ORDER BY e.completed_at ASC
    `;
    rows = data.map((e: Row) => ({
      student: e.student,
      course: e.course,
      completed_at: iso(e.completed_at) ?? "",
    }));
  } else if (report === "exercise_submissions") {
    headers = ["student", "course", "lesson", "exercise", "status", "submitted_at"];
    const data = await sql`
      SELECT u.username AS student, co.title AS course, l.title AS lesson,
             ex.title AS exercise, ea.status, ea.created_at AS submitted_at
      FROM learning_exerciseattempt ea
      JOIN auth_user u ON u.id = ea.user_id
      JOIN learning_exercise ex ON ex.id = ea.exercise_id
      JOIN learning_lesson l ON l.id = ex.lesson_id
      JOIN learning_chapter ch ON ch.id = l.chapter_id
      JOIN learning_course co ON co.id = ch.course_id
      ORDER BY ea.created_at ASC
    `;
    rows = data.map((a: Row) => ({
      student: a.student,
      course: a.course,
      lesson: a.lesson,
      exercise: a.exercise,
      status: a.status,
      submitted_at: iso(a.submitted_at),
    }));
  } else if (report === "certificates") {
    headers = ["student", "email", "certification", "credential_id", "earned_at"];
    const data = await sql`
      SELECT u.username AS student, u.email, cert.title AS certification,
             uc.certificate_code AS credential_id, uc.earned_at
      FROM learning_usercertification uc
      JOIN auth_user u ON u.id = uc.user_id
      JOIN learning_certification cert ON cert.id = uc.certification_id
      ORDER BY uc.earned_at ASC
    `;
    rows = data.map((r: Row) => ({
      student: r.student,
      email: r.email,
      certification: r.certification,
      credential_id: r.credential_id ?? "",
      earned_at: iso(r.earned_at),
    }));
  } else {
    headers = ["competition", "student", "status", "registered_at"];
    const data = await sql`
      SELECT comp.title AS competition, u.username AS student,
             cr.registration_status AS status, cr.created_at AS registered_at
      FROM learning_competitionregistration cr
      JOIN learning_competition comp ON comp.id = cr.competition_id
      JOIN auth_user u ON u.id = cr.user_id
      ORDER BY cr.created_at ASC
    `;
    rows = data.map((r: Row) => ({
      competition: r.competition,
      student: r.student,
      status: r.status,
      registered_at: iso(r.registered_at),
    }));
  }

  return new Response(toCsv(headers, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="code-yaar-${report}.csv"`,
    },
  });
});

// ─── Platform & Email Settings & Roles ──────────────────────────────────────

/** GET & PATCH /api/admin/settings/ */
admin.all("/settings/", async (c) => {
  const sql = getSql(c.env);
  if (c.req.method === "PATCH") {
    if (!c.get("isSuperuser")) {
      return c.json({ detail: "Superuser access required." }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (
      "maintenance_mode" in body ||
      "maintenance_message" in body ||
      "estimated_return_time" in body
    ) {
      const enabled =
        typeof body.maintenance_mode === "boolean" ? body.maintenance_mode : null;
      const msg =
        typeof body.maintenance_message === "string" ? body.maintenance_message : null;
      const eta =
        typeof body.estimated_return_time === "string" && body.estimated_return_time
          ? body.estimated_return_time
          : null;
      await sql`
        UPDATE learning_maintenancesettings
        SET is_enabled = COALESCE(${enabled}, is_enabled),
            maintenance_message = COALESCE(${msg}, maintenance_message),
            estimated_return_time = COALESCE(${eta}::timestamptz, estimated_return_time),
            updated_at = now()
        WHERE id = 1
      `;
    }
    if ("platform_name" in body || "enrollment_enabled" in body) {
      const existing = await sql`
        SELECT value FROM learning_platformsetting WHERE key = 'platform' LIMIT 1
      `;
      const val =
        existing[0]?.value && typeof existing[0].value === "object"
          ? { ...(existing[0].value as Record<string, unknown>) }
          : {};
      if (typeof body.platform_name === "string") val.platform_name = body.platform_name;
      if (typeof body.enrollment_enabled === "boolean") {
        val.enrollment_enabled = body.enrollment_enabled;
      }
      await sql`
        INSERT INTO learning_platformsetting (key, value, updated_at)
        VALUES ('platform', ${JSON.stringify(val)}::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
      `;
    }
  }

  const [maintRows, platRows] = await Promise.all([
    sql`SELECT * FROM learning_maintenancesettings WHERE id = 1 LIMIT 1`,
    sql`SELECT value FROM learning_platformsetting WHERE key = 'platform' LIMIT 1`,
  ]);
  const maint = maintRows[0] ?? {};
  const values =
    platRows[0]?.value && typeof platRows[0].value === "object"
      ? (platRows[0].value as Record<string, unknown>)
      : {};

  return c.json({
    platform_name: values.platform_name ?? "Code Yaar",
    logo_light: "/brand/logo.png",
    logo_dark: "/brand/logo.png",
    default_course_visibility: "published",
    supported_classes: ["Class X", "Class XI", "Class XII"],
    supported_subjects: ["Computer Science"],
    default_difficulty_options: ["beginner", "intermediate", "advanced"],
    enrollment_enabled: values.enrollment_enabled ?? true,
    notification_preferences: values.notification_preferences ?? {},
    maintenance_mode: Boolean(maint.is_enabled),
    maintenance_message: maint.maintenance_message ?? "",
    estimated_return_time: iso(maint.estimated_return_time) ?? "",
  });
});

/** GET & PATCH /api/admin/email/settings/ */
admin.all("/email/settings/", async (c) => {
  const sql = getSql(c.env);
  if (c.req.method === "PATCH") {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    await sql`
      INSERT INTO learning_platformsetting (key, value, updated_at)
      VALUES ('email', ${JSON.stringify(body)}::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET
        value = learning_platformsetting.value || EXCLUDED.value,
        updated_at = now()
    `;
  }
  const rows = await sql`
    SELECT value FROM learning_platformsetting WHERE key = 'email' LIMIT 1
  `;
  const val = (rows[0]?.value as Record<string, unknown> | undefined) ?? {};
  return c.json({
    from_email: c.env.RESEND_FROM_EMAIL ?? "noreply@codeyaar.tech",
    from_name: c.env.RESEND_FROM_NAME ?? "Code Yaar",
    provider: "resend",
    configured: Boolean(c.env.RESEND_API_KEY && !c.env.RESEND_API_KEY.startsWith("re_replace_me")),
    ...val,
  });
});

/** GET & POST /api/admin/roles/ */
admin.get("/roles/", async (c) => {
  const sql = getSql(c.env);
  const [superRows, groupRows] = await Promise.all([
    sql`SELECT count(*)::int AS cnt FROM auth_user WHERE is_superuser = true`,
    sql`
      SELECT g.name, count(ug.user_id)::int AS member_count
      FROM auth_group g
      LEFT JOIN auth_user_groups ug ON ug.group_id = g.id
      GROUP BY g.id, g.name
    `.catch(() => []),
  ]);
  const counts = new Map<string, number>();
  for (const r of groupRows) counts.set(String(r.name), num(r.member_count));

  return c.json([
    {
      id: 1,
      name: "Super Admin",
      group: null,
      description: "Full platform control, including role assignment.",
      capabilities: ["* (all capabilities)"],
      member_count: num(superRows[0]?.cnt),
      label: "Super Admin",
    },
    {
      id: 2,
      name: "Platform Administrator",
      group: "Administrators",
      description: "Runs the whole admin panel; role changes need a super user.",
      capabilities: ["courses.*", "users.view", "analytics.*", "competitions.*", "email.*"],
      member_count: counts.get("Administrators") ?? 0,
      label: "Platform Administrator",
    },
    {
      id: 3,
      name: "Instructor",
      group: "Instructors",
      description: "Creates and manages courses, chapters, lessons, and exercises.",
      capabilities: ["courses.author", "practicals.author"],
      member_count: counts.get("Instructors") ?? 0,
      label: "Instructor",
    },
  ]);
});

admin.post("/roles/", async (c) => {
  if (!c.get("isSuperuser")) {
    return c.json({ detail: "Only a superuser can assign roles." }, 403);
  }
  const sql = getSql(c.env);
  const body = (await c.req.json().catch(() => ({}))) as {
    user_id?: number;
    role?: string;
  };
  const targetId = Number(body.user_id);
  const role = typeof body.role === "string" ? body.role : "";
  if (!targetId || targetId === Number(c.get("userId"))) {
    return c.json({ detail: "Cannot modify your own role." }, 400);
  }
  if (!["student", "instructor", "admin"].includes(role)) {
    return c.json({ detail: "Invalid role." }, 400);
  }
  await sql`
    UPDATE learning_userprofile SET role = ${role}, updated_at = now()
    WHERE user_id = ${targetId}
  `;
  return c.json({ user_id: targetId, role });
});

// ─── Course Studio & Email Campaigns ────────────────────────────────────────

/** GET /api/admin/course-studio/ & /:id/ */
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

admin.get("/course-studio/:id/", async (c) => {
  const sql = getSql(c.env);
  const id = Number(c.req.param("id"));
  const courseRows = await sql`SELECT * FROM learning_course WHERE id = ${id} LIMIT 1`;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Not found." }, 404);

  const [chapters, lessons, exercises] = await Promise.all([
    sql`SELECT * FROM learning_chapter WHERE course_id = ${id} ORDER BY "order" ASC, id ASC`,
    sql`
      SELECT l.* FROM learning_lesson l
      JOIN learning_chapter ch ON ch.id = l.chapter_id
      WHERE ch.course_id = ${id}
      ORDER BY l."order" ASC, l.id ASC
    `,
    sql`
      SELECT e.* FROM learning_exercise e
      JOIN learning_lesson l ON l.id = e.lesson_id
      JOIN learning_chapter ch ON ch.id = l.chapter_id
      WHERE ch.course_id = ${id}
      ORDER BY e."order" ASC, e.id ASC
    `,
  ]);

  return c.json({ course, chapters, lessons, exercises });
});

admin.post("/course-studio/:id/publish/", async (c) => {
  const sql = getSql(c.env);
  const id = Number(c.req.param("id"));
  const rows = await sql`
    UPDATE learning_course
    SET is_published = true, is_active = true, updated_at = now()
    WHERE id = ${id}
    RETURNING *
  `;
  if (!rows[0]) return c.json({ detail: "Not found." }, 404);
  return c.json(rows[0]);
});

/** POST /api/admin/email-campaigns/:id/send/ — dispatches campaign via Resend */
admin.post("/email-campaigns/:id/send/", async (c) => {
  const sql = getSql(c.env);
  const id = Number(c.req.param("id"));
  const campRows = await sql`
    SELECT * FROM learning_emailcampaign WHERE id = ${id} LIMIT 1
  `;
  const campaign = campRows[0];
  if (!campaign) return c.json({ detail: "Not found." }, 404);

  const recipients = await sql`
    SELECT u.id, u.email
    FROM auth_user u
    JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.is_active = true
      AND u.email <> ''
      AND COALESCE((p.notification_preferences->>'marketing_emails')::boolean, true) = true
    LIMIT 100
  `;

  let sent = 0;
  for (const r of recipients) {
    const res = await sendEmail(c.env, {
      to: String(r.email),
      subject: String(campaign.subject ?? campaign.title ?? "Code Yaar Update"),
      html: String(campaign.html_body ?? campaign.body ?? ""),
      text: String(campaign.text_body ?? ""),
    });
    if (res.ok) sent += 1;
  }

  await sql`
    UPDATE learning_emailcampaign
    SET status = 'sent', sent_at = now()
    WHERE id = ${id}
  `.catch(() => undefined);

  return c.json({ id, sent_count: sent, total_targeted: recipients.length });
});

// ─── Admin CRUD & Read-Only Viewsets ────────────────────────────────────────

// ---------------------------------------------------------------------------
// Enriched admin list/detail endpoints.
// The Django admin serializers returned joined display fields (track titles,
// learner names, counts, progress). The generic CRUD layer only returns raw
// table rows, which left the admin tables blank and broke detail screens.
// These handlers return the raw columns PLUS the fields the admin UI reads.
// They are registered before the generic CRUD routes so they win on GET;
// writes keep using the validated generic handlers below.
// ---------------------------------------------------------------------------

function fullName(row: Row): string {
  const joined = `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim();
  return joined || String(row.username ?? "");
}

export function serializeAdminTrack(row: Row): Row {
  return {
    ...row,
    id: num(row.id),
    order: num(row.order),
    estimated_hours: num(row.estimated_hours),
    courses_count: num(row.courses_count),
    published_courses_count: num(row.published_courses_count),
  };
}

export function serializeAdminCourse(row: Row): Row {
  const enrollmentCount = num(row.enrollment_count);
  const completed = num(row.completed_enrollments);
  return {
    ...row,
    id: num(row.id),
    track_id: row.track_id == null ? null : num(row.track_id),
    track: row.track_id == null ? null : num(row.track_id),
    order: num(row.order),
    chapter_count: num(row.chapter_count),
    lesson_count: num(row.lesson_count),
    exercise_count: num(row.exercise_count),
    enrollment_count: enrollmentCount,
    completion_rate: enrollmentCount > 0 ? Math.round((completed / enrollmentCount) * 100) : 0,
  };
}

export function serializeAdminStudent(row: Row): Row {
  return {
    ...row,
    id: num(row.id),
    user_id: num(row.user_id),
    username: String(row.username ?? ""),
    email: String(row.email ?? ""),
    first_name: String(row.first_name ?? ""),
    last_name: String(row.last_name ?? ""),
    full_name: fullName(row),
    enrollment_count: num(row.enrollment_count),
    completed_courses: num(row.completed_courses),
    completed_lessons: num(row.completed_lessons),
  };
}

export function serializeAdminEnrollment(row: Row): Row {
  const total = num(row.total_lessons);
  const completed = num(row.completed_lessons);
  const isCompleted = String(row.status ?? "") === "completed";
  const progress = total > 0 ? Math.round((completed / total) * 100) : isCompleted ? 100 : 0;
  return {
    ...row,
    id: num(row.id),
    user: num(row.user_id),
    user_id: num(row.user_id),
    student_name: fullName(row),
    student_email: String(row.email ?? ""),
    course: num(row.course_id),
    course_id: num(row.course_id),
    course_title: String(row.course_title ?? ""),
    course_slug: String(row.course_slug ?? ""),
    track_title: row.track_title == null ? "" : String(row.track_title),
    completed_lessons: completed,
    total_lessons: total,
    progress_percentage: Math.min(100, Math.max(0, progress)),
  };
}

export function serializeAdminLesson(row: Row): Row {
  const chapterId = row.chapter_id == null ? null : num(row.chapter_id);
  return {
    ...row,
    id: num(row.id),
    chapter: chapterId,
    chapter_id: chapterId,
    chapter_title: String(row.chapter_title ?? ""),
    course_title: String(row.course_title ?? ""),
    exercise_count: num(row.exercise_count),
  };
}

interface EnrichedListConfig {
  path: string;
  /** Comma-separated select list (without the SELECT keyword). */
  columns: string;
  /** FROM ... JOIN ... clause including table aliases. */
  from: string;
  idExpr: string;
  orderBy: string;
  searchColumns: string[];
  serialize: (row: Row) => Row;
}

function registerEnrichedListRoutes(router: Hono<AppEnv>, cfg: EnrichedListConfig): void {
  router.get(`/${cfg.path}/`, async (c) => {
    const sql = getSql(c.env);
    const pageQuery = parsePage(c);
    const search = c.req.query("search")?.trim() ?? "";

    const params: unknown[] = [];
    let whereClause = "";
    if (search && cfg.searchColumns.length > 0) {
      params.push(`%${search}%`);
      whereClause = `WHERE (${cfg.searchColumns.map((col) => `${col}::text ILIKE $1`).join(" OR ")})`;
    }

    const countRows = await (sql.unsafe as any)(
      `SELECT count(*)::int AS total ${cfg.from} ${whereClause}`,
      params,
    );
    const total = num(countRows[0]?.total);

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rows = await (sql.unsafe as any)(
      `SELECT ${cfg.columns} ${cfg.from} ${whereClause} ORDER BY ${cfg.orderBy} LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, pageQuery.pageSize, pageQuery.offset],
    );

    return c.json(paginate(c, total, (rows as Row[]).map(cfg.serialize), pageQuery));
  });

  router.get(`/${cfg.path}/:id/`, async (c) => {
    const sql = getSql(c.env);
    const id = c.req.param("id") ?? "";
    const rows = await (sql.unsafe as any)(
      `SELECT ${cfg.columns} ${cfg.from} WHERE ${cfg.idExpr}::text = $1 LIMIT 1`,
      [id],
    );
    const row = (rows as Row[])[0];
    if (!row) return c.json({ detail: "Not found." }, 404);
    return c.json(cfg.serialize(row));
  });
}

registerEnrichedListRoutes(admin, {
  path: "tracks",
  columns: `t.*,
    (SELECT count(*)::int FROM learning_course c WHERE c.track_id = t.id AND c.is_active = true) AS courses_count,
    (SELECT count(*)::int FROM learning_course c WHERE c.track_id = t.id AND c.is_active = true AND c.is_published = true) AS published_courses_count`,
  from: "FROM learning_careertrack t",
  idExpr: "t.id",
  orderBy: 't."order" ASC, t.title ASC',
  searchColumns: ["t.title", "t.slug", "t.description"],
  serialize: serializeAdminTrack,
});

registerEnrichedListRoutes(admin, {
  path: "courses",
  columns: `c.*, t.title AS track_title,
    (SELECT count(*)::int FROM learning_chapter ch WHERE ch.course_id = c.id AND ch.is_active = true) AS chapter_count,
    (SELECT count(*)::int FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id WHERE ch.course_id = c.id AND ch.is_active = true AND l.is_active = true) AS lesson_count,
    (SELECT count(*)::int FROM learning_exercise e JOIN learning_lesson l ON l.id = e.lesson_id JOIN learning_chapter ch ON ch.id = l.chapter_id WHERE ch.course_id = c.id AND ch.is_active = true AND l.is_active = true AND e.is_active = true) AS exercise_count,
    (SELECT count(*)::int FROM learning_enrollment e WHERE e.course_id = c.id) AS enrollment_count,
    (SELECT count(*)::int FROM learning_enrollment e WHERE e.course_id = c.id AND e.status = 'completed') AS completed_enrollments`,
  from: "FROM learning_course c LEFT JOIN learning_careertrack t ON t.id = c.track_id",
  idExpr: "c.id",
  orderBy: 'c."order" ASC, c.id DESC',
  searchColumns: ["c.title", "c.slug", "c.description"],
  serialize: serializeAdminCourse,
});

registerEnrichedListRoutes(admin, {
  path: "lessons",
  columns: `l.*, ch.title AS chapter_title, c.title AS course_title,
    (SELECT count(*)::int FROM learning_exercise e WHERE e.lesson_id = l.id AND e.is_active = true) AS exercise_count`,
  from: "FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id JOIN learning_course c ON c.id = ch.course_id",
  idExpr: "l.id",
  orderBy: 'l.chapter_id ASC, l."order" ASC, l.id ASC',
  searchColumns: ["l.title", "l.slug"],
  serialize: serializeAdminLesson,
});

registerEnrichedListRoutes(admin, {
  path: "students",
  columns: `p.*, u.username, u.email, u.first_name, u.last_name, u.date_joined, u.is_active,
    (SELECT count(*)::int FROM learning_enrollment e WHERE e.user_id = p.user_id) AS enrollment_count,
    (SELECT count(*)::int FROM learning_enrollment e WHERE e.user_id = p.user_id AND e.status = 'completed') AS completed_courses,
    (SELECT count(*)::int FROM learning_lessonprogress lp WHERE lp.user_id = p.user_id AND lp.status = 'completed') AS completed_lessons`,
  from: "FROM learning_userprofile p JOIN auth_user u ON u.id = p.user_id",
  idExpr: "p.id",
  orderBy: "p.created_at DESC",
  searchColumns: ["u.username", "u.email", "u.first_name", "u.last_name", "p.institution"],
  serialize: serializeAdminStudent,
});

registerEnrichedListRoutes(admin, {
  path: "enrollments",
  columns: `e.id, e.enrolled_at, e.completed_at, e.last_activity_at, e.status, e.course_id, e.user_id, e.last_lesson_id,
    u.username, u.email, u.first_name, u.last_name,
    c.title AS course_title, c.slug AS course_slug,
    t.title AS track_title,
    (SELECT count(*)::int FROM learning_lesson l JOIN learning_chapter ch ON ch.id = l.chapter_id WHERE ch.course_id = e.course_id AND ch.is_active = true AND l.is_active = true) AS total_lessons,
    (SELECT count(*)::int FROM learning_lessonprogress lp JOIN learning_lesson l ON l.id = lp.lesson_id JOIN learning_chapter ch ON ch.id = l.chapter_id WHERE lp.user_id = e.user_id AND ch.course_id = e.course_id AND lp.status = 'completed') AS completed_lessons`,
  from: "FROM learning_enrollment e JOIN auth_user u ON u.id = e.user_id JOIN learning_course c ON c.id = e.course_id LEFT JOIN learning_careertrack t ON t.id = c.track_id",
  idExpr: "e.id",
  orderBy: "e.enrolled_at DESC",
  searchColumns: ["e.status", "u.username", "u.email", "c.title"],
  serialize: serializeAdminEnrollment,
});

registerCrudRoutes(admin, {
  path: "tracks",
  table: "learning_careertrack",
  orderBy: '"order" ASC, title ASC',
  searchColumns: ["title", "slug", "description"],
  writableColumns: [
    "title", "slug", "description", "category", "difficulty", "estimated_hours",
    "order", "is_active", "is_published", "icon", "cover_image", "learning_objectives",
  ],
});

registerCrudRoutes(admin, {
  path: "courses",
  table: "learning_course",
  orderBy: '"order" ASC, id DESC',
  searchColumns: ["title", "slug", "description"],
  writableColumns: [
    "track_id", "title", "slug", "description", "category", "difficulty",
    "language", "estimated_hours", "order", "is_active", "is_published",
    "certification_enabled", "require_all_lessons", "require_final_assessment",
    "certification_passing_score", "publish_at",
  ],
});

registerCrudRoutes(admin, {
  path: "chapters",
  table: "learning_chapter",
  orderBy: 'course_id ASC, "order" ASC',
  searchColumns: ["title", "slug"],
  writableColumns: ["course_id", "title", "slug", "description", "order", "is_active"],
});

registerCrudRoutes(admin, {
  path: "lessons",
  table: "learning_lesson",
  orderBy: 'chapter_id ASC, "order" ASC',
  searchColumns: ["title", "slug"],
  writableColumns: [
    "chapter_id", "title", "slug", "content", "lesson_type",
    "estimated_minutes", "xp_reward", "order", "is_active",
  ],
});

registerCrudRoutes(admin, {
  path: "exercises",
  table: "learning_exercise",
  orderBy: 'lesson_id ASC, "order" ASC',
  searchColumns: ["title"],
  writableColumns: [
    "lesson_id", "title", "exercise_type", "prompt", "starter_code",
    "solution_code", "test_cases", "choices", "correct_choice", "hint",
    "xp_reward", "order", "is_active", "is_final_assessment",
  ],
});

registerCrudRoutes(admin, {
  path: "course-categories",
  table: "learning_coursecategory",
  orderBy: '"order" ASC, name ASC',
  searchColumns: ["name", "slug"],
  writableColumns: ["name", "slug", "description", "order", "is_active"],
});

registerCrudRoutes(admin, {
  path: "practical-classes",
  table: "learning_practicalclass",
  orderBy: '"order" ASC, title ASC',
  searchColumns: ["title", "slug"],
  writableColumns: ["title", "slug", "description", "order", "is_active", "is_published"],
});

registerCrudRoutes(admin, {
  path: "practical-subjects",
  table: "learning_practicalsubject",
  orderBy: 'practical_class_id ASC, "order" ASC',
  searchColumns: ["title", "slug"],
  writableColumns: ["practical_class_id", "title", "slug", "description", "order", "is_active"],
});

registerCrudRoutes(admin, {
  path: "practicals",
  table: "learning_practical",
  orderBy: 'subject_id ASC, "order" ASC',
  searchColumns: ["title", "slug", "chapter_topic"],
  writableColumns: [
    "practical_class_id", "subject_id", "title", "slug", "practical_number",
    "chapter_topic", "aim", "theory", "algorithm", "code", "expected_output",
    "viva_questions", "language", "order", "is_active", "is_published",
  ],
});

// Competitions: derive the lifecycle status and registration count the admin
// list renders (the raw table has neither column).
registerEnrichedListRoutes(admin, {
  path: "competitions",
  columns: `comp.*,
    (SELECT count(*)::int FROM learning_competitionregistration cr WHERE cr.competition_id = comp.id AND cr.registration_status IN ('registered', 'approved')) AS participant_count`,
  from: "FROM learning_competition comp",
  idExpr: "comp.id",
  orderBy: "comp.created_at DESC",
  searchColumns: ["comp.title", "comp.slug"],
  serialize: (row) => ({
    ...row,
    id: num(row.id),
    participant_count: num(row.participant_count),
    status: competitionStatus(row),
  }),
});

registerCrudRoutes(admin, {
  path: "competitions",
  table: "learning_competition",
  orderBy: "created_at DESC",
  searchColumns: ["title", "slug"],
  writableColumns: [
    "title", "slug", "short_description", "description", "category",
    "difficulty", "format", "delivery_mode", "participant_limit",
    "competition_rules", "registration_start", "registration_deadline",
    "competition_start", "submission_deadline", "is_published", "is_archived",
  ],
});

registerCrudRoutes(admin, {
  path: "registration-form-fields",
  table: "learning_registrationformfield",
  orderBy: 'competition_id ASC, "order" ASC',
  searchColumns: ["label", "field_name"],
  writableColumns: [
    "competition_id", "label", "field_name", "field_type",
    "required", "placeholder", "help_text", "options", "order", "is_active",
  ],
});

registerCrudRoutes(admin, {
  path: "announcements",
  table: "learning_announcement",
  orderBy: "created_at DESC",
  searchColumns: ["title", "slug"],
  writableColumns: [
    "title", "slug", "category", "content", "status", "target_audience",
    "scheduled_at", "published_at", "expires_at",
  ],
});

registerCrudRoutes(admin, {
  path: "platform-updates",
  table: "learning_platformupdate",
  orderBy: "created_at DESC",
  searchColumns: ["title", "slug", "version"],
  writableColumns: [
    "title", "slug", "version", "category", "summary", "content",
    "change_list", "status", "target_audience", "published_at",
  ],
});

registerCrudRoutes(admin, {
  path: "achievements",
  table: "learning_achievement",
  orderBy: "title ASC",
  searchColumns: ["title", "slug"],
  writableColumns: ["title", "slug", "description", "icon", "category", "xp_bonus", "criteria", "is_active"],
});

registerCrudRoutes(admin, {
  path: "email-campaigns",
  table: "learning_emailcampaign",
  orderBy: "created_at DESC",
  searchColumns: ["title", "subject"],
  writableColumns: ["title", "subject", "html_body", "text_body", "status", "target_audience"],
});

registerCrudRoutes(admin, {
  path: "email-templates",
  table: "learning_emailtemplate",
  orderBy: "id DESC",
  searchColumns: ["name", "subject"],
  writableColumns: ["name", "slug", "subject", "html_body", "text_body", "is_active"],
});

registerCrudRoutes(admin, {
  path: "email-themes",
  table: "learning_emailtheme",
  orderBy: "id DESC",
  searchColumns: ["name"],
  writableColumns: ["name", "primary_color", "background_color", "footer_text", "is_default"],
});

registerCrudRoutes(admin, {
  path: "email-automations",
  table: "learning_emailautomationrule",
  orderBy: "id DESC",
  searchColumns: ["name", "trigger_event"],
  writableColumns: ["name", "trigger_event", "template_id", "delay_minutes", "is_active"],
});

// Read-only admin tables
registerCrudRoutes(admin, {
  path: "students",
  table: "learning_userprofile",
  orderBy: "created_at DESC",
  searchColumns: ["role", "institution"],
  writableColumns: [],
  readOnly: true,
});

registerCrudRoutes(admin, {
  path: "instructors",
  table: "learning_userprofile",
  orderBy: "created_at DESC",
  searchColumns: ["role", "institution"],
  writableColumns: [],
  readOnly: true,
});

registerCrudRoutes(admin, {
  path: "enrollments",
  table: "learning_enrollment",
  orderBy: "enrolled_at DESC",
  searchColumns: ["status"],
  writableColumns: [],
  readOnly: true,
});

registerCrudRoutes(admin, {
  path: "hackathon-registrations",
  table: "learning_competitionregistration",
  orderBy: "created_at DESC",
  searchColumns: ["registration_status"],
  writableColumns: [],
  readOnly: true,
});

registerCrudRoutes(admin, {
  path: "certificates",
  table: "certificates_certificate",
  orderBy: "issued_at DESC",
  searchColumns: ["credential_id", "student_name", "course_title"],
  writableColumns: [],
  readOnly: true,
});

registerCrudRoutes(admin, {
  path: "audit-logs",
  table: "learning_authenticationauditlog",
  orderBy: "created_at DESC",
  searchColumns: ["event", "identifier"],
  writableColumns: [],
  readOnly: true,
});

export default admin;
