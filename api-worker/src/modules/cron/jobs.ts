import type { Env } from "../../types";
import { getSql } from "../../database/client";
import { sendEmail } from "../auth/email";

type Row = Record<string, any>;

/** Escape untrusted text before interpolating into HTML email templates. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveSiteUrl(env: Env): string {
  return (env.SITE_URL ?? env.FRONTEND_URL ?? "https://codeyaar.tech").replace(/\/+$/, "");
}

function absoluteUrl(siteUrl: string, link: string, fallback: string): string {
  const trimmed = link.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return trimmed;
  return `${siteUrl}/${trimmed.replace(/^\/+/, "")}`;
}

/**
 * Publishes any courses whose scheduled `publish_at` timestamp has passed,
 * skipping courses that lack learner-visible lesson content (mirroring Django's
 * `publish_scheduled_courses` management command and publish readiness gate).
 */
export async function publishScheduledCourses(
  env: Env,
): Promise<{ published: number; blocked: number }> {
  const sql = getSql(env);
  const due = (await sql`
    SELECT c.id, c.slug, c.title,
           EXISTS (
             SELECT 1
             FROM learning_chapter ch
             JOIN learning_lesson l ON l.chapter_id = ch.id
             WHERE ch.course_id = c.id
               AND ch.is_active = true
               AND l.is_active = true
               AND (
                 btrim(COALESCE(l.content_body, '')) <> ''
                 OR btrim(COALESCE(l.video_url, '')) <> ''
                 OR EXISTS (
                   SELECT 1 FROM learning_exercise e
                   WHERE e.lesson_id = l.id AND e.is_active = true
                 )
               )
           ) AS has_content
    FROM learning_course c
    WHERE c.is_published = false
      AND c.archived_at IS NULL
      AND c.publish_at IS NOT NULL
      AND c.publish_at <= now()
    ORDER BY c.id ASC
  `) as Row[];

  let published = 0;
  let blocked = 0;

  for (const course of due) {
    if (!course.has_content) {
      blocked += 1;
      console.warn(
        `[cron] publish_scheduled_courses: skipped course #${course.id} ("${course.title}") — no active lesson content`,
      );
      continue;
    }

    const updated = (await sql`
      UPDATE learning_course
      SET is_published = true,
          is_active = true,
          published_at = now(),
          publish_at = NULL,
          updated_at = now()
      WHERE id = ${course.id}
        AND is_published = false
        AND archived_at IS NULL
        AND publish_at IS NOT NULL
        AND publish_at <= now()
      RETURNING id
    `) as Row[];

    if (updated.length > 0) {
      published += 1;
    }
  }

  return { published, blocked };
}

/**
 * Sends daily or weekly notification digests via Resend to opted-in users.
 * Mirrors Django's `send_digest` management command:
 * - Includes only `learning_usernotification` rows in the window not already emailed individually.
 * - Uses `learning_notificationemaillog` with `email_key = digest:{frequency}:{userId}:{YYYY-MM-DD}` for idempotency.
 */
export async function sendDigestEmails(
  env: Env,
  frequency: "daily" | "weekly",
): Promise<{ sent: number; targeted: number }> {
  const sql = getSql(env);
  const intervalText = frequency === "daily" ? "1 day" : "7 days";
  const siteUrl = resolveSiteUrl(env);
  const today = new Date().toISOString().slice(0, 10);
  const notificationsUrl = `${siteUrl}/notifications`;

  const recipients = (await sql`
    SELECT u.id, u.email, u.username, u.first_name
    FROM auth_user u
    JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.is_active = true
      AND u.email <> ''
      AND p.notification_preferences->>'email_digest' = ${frequency}
    ORDER BY u.id ASC
    LIMIT 100
  `) as Row[];

  let sent = 0;
  let targeted = 0;

  for (const r of recipients) {
    const userId = Number(r.id);
    const emailKey = `digest:${frequency}:${userId}:${today}`;

    const existing = (await sql`
      SELECT id FROM learning_notificationemaillog
      WHERE email_key = ${emailKey}
        AND status IN ('queued', 'sent', 'render_only')
      LIMIT 1
    `) as Row[];
    if (existing.length > 0) continue;

    const notifications = (await sql`
      SELECT n.id, n.title, n.body, n.link
      FROM learning_usernotification n
      WHERE n.user_id = ${userId}
        AND n.created_at >= now() - ${intervalText}::interval
        AND n.created_at <= now()
        AND NOT EXISTS (
          SELECT 1 FROM learning_notificationemaillog l
          WHERE l.user_id = ${userId}
            AND l.notification_id = n.id
            AND l.status IN ('queued', 'sent', 'render_only')
        )
      ORDER BY n.created_at ASC, n.id ASC
    `) as Row[];

    if (notifications.length === 0) continue;
    targeted += 1;

    const name = String(r.first_name ?? "").trim() || String(r.username ?? "Learner");
    const label = frequency === "daily" ? "Daily digest" : "Weekly digest";
    const subject = `Your Code Yaar ${frequency} digest`;

    const htmlItems = notifications
      .map((n) => {
        const title = escapeHtml(n.title);
        const body = escapeHtml(n.body);
        const url = escapeHtml(absoluteUrl(siteUrl, String(n.link ?? ""), notificationsUrl));
        return `<li style="margin-bottom:10px"><a href="${url}"><strong>${title}</strong></a>${body ? `<br/><span>${body}</span>` : ""}</li>`;
      })
      .join("");

    const textItems = notifications
      .map((n) => {
        const url = absoluteUrl(siteUrl, String(n.link ?? ""), notificationsUrl);
        return `- ${String(n.title ?? "")}${n.body ? `: ${String(n.body)}` : ""} (${url})`;
      })
      .join("\n");

    const result = await sendEmail(env, {
      to: String(r.email),
      subject,
      html: `
        <p>Hi ${escapeHtml(name)},</p>
        <p>Here is your ${escapeHtml(label.toLowerCase())} from Code Yaar:</p>
        <ul>${htmlItems}</ul>
        <p><a href="${escapeHtml(notificationsUrl)}" style="background:#2563eb;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">View all notifications</a></p>
      `,
      text: `Hi ${name},\n\n${label} from Code Yaar:\n${textItems}\n\nView all: ${notificationsUrl}`,
    });

    const status = result.ok
      ? "sent"
      : result.error === "resend_not_configured"
        ? "render_only"
        : "failed";
    const errorText = result.ok ? "" : String(result.error ?? "").slice(0, 500);

    await sql`
      INSERT INTO learning_notificationemaillog
        (user_id, notification_id, email_key, kind, category, subject, status, error, attempted_at, sent_at, created_at)
      VALUES
        (${userId}, NULL, ${emailKey}, 'digest', '', ${subject}, ${status}, ${errorText}, now(), ${result.ok ? new Date() : null}, now())
      ON CONFLICT (email_key) DO UPDATE SET
        status = EXCLUDED.status,
        error = EXCLUDED.error,
        attempted_at = EXCLUDED.attempted_at,
        sent_at = COALESCE(EXCLUDED.sent_at, learning_notificationemaillog.sent_at)
    `;

    if (result.ok) sent += 1;
  }

  return { sent, targeted };
}

interface ReminderTarget {
  userId: number;
  email: string;
  competitionId: number;
  competitionSlug: string;
  competitionTitle: string;
  kind: "registration-close" | "start-soon" | "submission-deadline";
  title: string;
  body: string;
  subject: string;
}

async function deliverCompetitionReminder(
  sql: ReturnType<typeof getSql>,
  env: Env,
  siteUrl: string,
  target: ReminderTarget,
): Promise<boolean> {
  const key = `reminder:${target.kind}:${target.competitionId}:${target.userId}`;
  const link = `/competitions/${target.competitionSlug}`;
  const fullUrl = `${siteUrl}${link}`;

  const existing = (await sql`
    SELECT id FROM learning_notificationemaillog
    WHERE email_key = ${key}
      AND status IN ('queued', 'sent', 'render_only')
    LIMIT 1
  `) as Row[];
  if (existing.length > 0) return false;

  const notifRows = (await sql`
    INSERT INTO learning_usernotification
      (user_id, type, category, title, body, link, related_object_type, related_object_id, dedupe_key, created_at, updated_at)
    VALUES
      (${target.userId}, 'competition_reminder', 'competition', ${target.title}, ${target.body}, ${link}, 'competition', ${String(target.competitionId)}, ${key}, now(), now())
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  `) as Row[];

  const notificationId = notifRows[0]?.id ? Number(notifRows[0].id) : null;

  const result = await sendEmail(env, {
    to: target.email,
    subject: target.subject,
    html: `
      <p><strong>${escapeHtml(target.title)}</strong></p>
      <p>${escapeHtml(target.body)}</p>
      <p><a href="${escapeHtml(fullUrl)}" style="background:#2563eb;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">View competition</a></p>
    `,
    text: `${target.title}\n\n${target.body}\n\nView competition: ${fullUrl}`,
  });

  const status = result.ok
    ? "sent"
    : result.error === "resend_not_configured"
      ? "render_only"
      : "failed";
  const errorText = result.ok ? "" : String(result.error ?? "").slice(0, 500);

  await sql`
    INSERT INTO learning_notificationemaillog
      (user_id, notification_id, email_key, kind, category, subject, status, error, attempted_at, sent_at, created_at)
    VALUES
      (${target.userId}, ${notificationId}, ${key}, 'competition_reminder', 'competition', ${target.subject}, ${status}, ${errorText}, now(), ${result.ok ? new Date() : null}, now())
    ON CONFLICT (email_key) DO UPDATE SET
      status = EXCLUDED.status,
      error = EXCLUDED.error,
      attempted_at = EXCLUDED.attempted_at,
      sent_at = COALESCE(EXCLUDED.sent_at, learning_notificationemaillog.sent_at)
  `;

  return result.ok;
}

/**
 * Sends idempotent competition deadline reminders mirroring Django's `send_reminders` command:
 * - Registration closing within 48 hours (verified, unregistered non-organizers)
 * - Competition starting within 24 hours (registered/approved participants)
 * - Submission deadline within 24 hours (registered/approved participants)
 */
export async function sendReminders(env: Env): Promise<{ sent: number; targeted: number }> {
  const sql = getSql(env);
  const siteUrl = resolveSiteUrl(env);
  let sent = 0;
  let targeted = 0;

  // 1. Registration closing within 48h
  const regClosing = (await sql`
    SELECT c.id AS competition_id, c.slug, c.title, c.registration_deadline,
           u.id AS user_id, u.email
    FROM learning_competition c
    JOIN auth_user u ON u.is_active = true AND u.email <> '' AND u.id <> c.organizer_id
    JOIN learning_userprofile p ON p.user_id = u.id AND p.email_verified = true
    WHERE c.is_published = true
      AND c.is_archived = false
      AND c.registration_start <= now()
      AND c.registration_deadline > now()
      AND c.registration_deadline <= now() + interval '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM learning_competitionregistration cr
        WHERE cr.competition_id = c.id AND cr.user_id = u.id
      )
    ORDER BY c.id ASC, u.id ASC
    LIMIT 100
  `) as Row[];

  for (const r of regClosing) {
    targeted += 1;
    const deadline = new Date(String(r.registration_deadline)).toUTCString();
    const ok = await deliverCompetitionReminder(sql, env, siteUrl, {
      userId: Number(r.user_id),
      email: String(r.email),
      competitionId: Number(r.competition_id),
      competitionSlug: String(r.slug),
      competitionTitle: String(r.title),
      kind: "registration-close",
      title: `Registration closes soon: ${String(r.title)}`,
      body: `Registration closes on ${deadline}. Apply before the deadline.`,
      subject: `Registration closes soon — ${String(r.title)}`,
    });
    if (ok) sent += 1;
  }

  // 2. Starting soon within 24h
  const startingSoon = (await sql`
    SELECT c.id AS competition_id, c.slug, c.title, c.competition_start,
           u.id AS user_id, u.email
    FROM learning_competition c
    JOIN learning_competitionregistration cr
      ON cr.competition_id = c.id
     AND cr.registration_status IN ('registered', 'approved')
    JOIN auth_user u ON u.id = cr.user_id AND u.is_active = true AND u.email <> ''
    WHERE c.is_published = true
      AND c.is_archived = false
      AND c.competition_start > now()
      AND c.competition_start <= now() + interval '24 hours'
      AND c.submission_deadline > now()
    ORDER BY c.id ASC, u.id ASC
    LIMIT 100
  `) as Row[];

  for (const r of startingSoon) {
    targeted += 1;
    const starts = new Date(String(r.competition_start)).toUTCString();
    const ok = await deliverCompetitionReminder(sql, env, siteUrl, {
      userId: Number(r.user_id),
      email: String(r.email),
      competitionId: Number(r.competition_id),
      competitionSlug: String(r.slug),
      competitionTitle: String(r.title),
      kind: "start-soon",
      title: `${String(r.title)} starts soon`,
      body: `The competition starts on ${starts}. Get ready to build.`,
      subject: `Starts soon — ${String(r.title)}`,
    });
    if (ok) sent += 1;
  }

  // 3. Submission deadline within 24h
  const subClosing = (await sql`
    SELECT c.id AS competition_id, c.slug, c.title, c.submission_deadline,
           u.id AS user_id, u.email
    FROM learning_competition c
    JOIN learning_competitionregistration cr
      ON cr.competition_id = c.id
     AND cr.registration_status IN ('registered', 'approved')
    JOIN auth_user u ON u.id = cr.user_id AND u.is_active = true AND u.email <> ''
    WHERE c.is_published = true
      AND c.is_archived = false
      AND c.competition_start <= now()
      AND c.submission_deadline > now()
      AND c.submission_deadline <= now() + interval '24 hours'
    ORDER BY c.id ASC, u.id ASC
    LIMIT 100
  `) as Row[];

  for (const r of subClosing) {
    targeted += 1;
    const deadline = new Date(String(r.submission_deadline)).toUTCString();
    const ok = await deliverCompetitionReminder(sql, env, siteUrl, {
      userId: Number(r.user_id),
      email: String(r.email),
      competitionId: Number(r.competition_id),
      competitionSlug: String(r.slug),
      competitionTitle: String(r.title),
      kind: "submission-deadline",
      title: `Submission deadline: ${String(r.title)}`,
      body: `Your submission is due by ${deadline}. Submit before time runs out.`,
      subject: `Submission deadline approaching — ${String(r.title)}`,
    });
    if (ok) sent += 1;
  }

  return { sent, targeted };
}

/**
 * Dispatches Cloudflare Cron Trigger schedules with per-job error isolation.
 */
export async function runScheduledJob(cron: string, env: Env): Promise<void> {
  if (cron === "*/15 * * * *") {
    const res = await publishScheduledCourses(env);
    console.log(
      `[cron] publish_scheduled_courses: ${res.published} published, ${res.blocked} blocked`,
    );
    return;
  }
  if (cron === "0 9 * * *") {
    try {
      const digest = await sendDigestEmails(env, "daily");
      console.log(`[cron] daily digest: ${digest.sent}/${digest.targeted}`);
    } catch (error) {
      console.error("[cron] daily digest failed:", error);
    }
    try {
      const reminders = await sendReminders(env);
      console.log(`[cron] competition reminders: ${reminders.sent}/${reminders.targeted}`);
    } catch (error) {
      console.error("[cron] competition reminders failed:", error);
    }
    return;
  }
  if (cron === "0 9 * * 1") {
    const digest = await sendDigestEmails(env, "weekly");
    console.log(`[cron] weekly digest: ${digest.sent}/${digest.targeted}`);
    return;
  }
  console.warn(`[cron] unhandled schedule: ${cron}`);
}
