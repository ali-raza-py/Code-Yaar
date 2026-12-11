import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";

/**
 * Profiles and the social graph.
 *
 * Mirrors the Django endpoints `profile_stats_view`, `public_profile_view`,
 * `follow_user_view`, `user_followers_view` and `user_following_view`.
 * Public reads never expose email or other account-private fields, and a
 * private/unknown profile resolves to the same 404.
 */

type Row = Record<string, any>;

const users = new Hono<AppEnv>();

const usernameSchema = z.string().trim().min(1).max(150);

const limitQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function intOr(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function avatarUrl(env: AppEnv["Bindings"], value: unknown): string {
  if (!value) return "";
  const text = String(value);
  if (text.startsWith("http://") || text.startsWith("https://")) return text;
  const path = text.startsWith("/") ? text : `/${text}`;
  const base = (env.BACKEND_URL ?? "").replace(/\/+$/, "");
  return `${base}${path}`;
}

function displayName(row: Row): string {
  const full = `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim();
  return full || String(row.username ?? "");
}

function verificationUrl(env: AppEnv["Bindings"], credentialId: unknown): string | null {
  if (!credentialId) return null;
  const base = (env.SITE_URL ?? env.FRONTEND_URL ?? "").replace(/\/+$/, "");
  return `${base}/verify/badge/${String(credentialId)}`;
}

const CATEGORY_PALETTE: Record<string, string> = {
  course: "Course Completion",
  chapter: "Chapter Completion",
  streak: "Dedication",
  exercise: "Problem Solver",
  skill: "Skill",
  special: "Distinction",
  excellence: "Excellence Award",
  project: "Project Builder",
};

const SLUG_PALETTE: Record<string, string> = {
  "python-foundations-complete": "Python Fundamentals",
  "git-foundations-complete": "Version Control",
  "first-lesson": "Getting Started",
  "chapter-master": "Chapter Mastery",
  "streak-7": "Consistency",
  "problem-solver": "Code Mastery",
  "project-builder": "Project Builder",
  "excellence-award": "Excellence Award",
};

function categoryLabel(slug: string, category: string): string {
  return SLUG_PALETTE[slug] ?? CATEGORY_PALETTE[category] ?? "Distinction";
}

function levelLabel(xpBonus: number): string {
  if (xpBonus >= 400) return "Distinction";
  if (xpBonus >= 200) return "Advanced";
  if (xpBonus >= 50) return "Intermediate";
  return "Foundational";
}

function difficultyLabel(value: unknown): string {
  const text = String(value ?? "");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * GET /api/profile/stats/
 * Comprehensive profile dashboard for the authenticated user. Every counter is
 * derived from real rows; the achievements block reuses the same progress
 * rules as the Django view.
 */
users.get("/profile/stats/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));

  const userRows = await sql`
    SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.date_joined,
           p.id AS profile_id, p.avatar, p.bio, p.location, p.role,
           p.website_url, p.xp_points, p.streak_days, p.longest_streak, p.level,
           p.is_profile_public, p.show_badges, p.show_activity, p.show_courses,
           p.notification_preferences, p.last_active_at
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE u.id = ${userId}
    LIMIT 1
  `;
  const user = userRows[0];
  if (!user) return c.json({ detail: "Not found." }, 404);

  const hasProfile = user.profile_id != null;
  const profileId = hasProfile ? num(user.profile_id) : 0;
  const xpPoints = hasProfile ? num(user.xp_points) : 0;
  const streakDays = hasProfile ? num(user.streak_days) : 0;

  const enrollmentRows = await sql`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE status = 'active')::int AS active,
           count(*) FILTER (WHERE status = 'completed')::int AS completed
    FROM learning_enrollment
    WHERE user_id = ${userId}
  `;
  const enrollmentStats = enrollmentRows[0] ?? {};

  const attemptRows = await sql`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE status = 'correct')::int AS correct,
           count(DISTINCT exercise_id) FILTER (WHERE status = 'correct')::int AS unique_solved
    FROM learning_exerciseattempt
    WHERE user_id = ${userId}
  `;
  const attemptStats = attemptRows[0] ?? {};

  const lessonRows = await sql`
    SELECT count(*) FILTER (WHERE status IN ('completed', 'mastered'))::int AS completed,
           count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress
    FROM learning_lessonprogress
    WHERE user_id = ${userId}
  `;
  const lessonStats = lessonRows[0] ?? {};

  const lessonsCompleted = num(lessonStats.completed);
  const uniqueExercisesSolved = num(attemptStats.unique_solved);

  const xpBreakdownRows = await sql`
    SELECT action, SUM(amount)::int AS total
    FROM learning_xptransaction
    WHERE user_id = ${userId}
    GROUP BY action
  `;
  const xpBreakdown: Record<string, number> = {};
  for (const row of xpBreakdownRows) {
    xpBreakdown[String(row.action)] = num(row.total);
  }

  const xpRows = await sql`
    SELECT id, amount, action, description, created_at
    FROM learning_xptransaction
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
    LIMIT 10
  `;
  const xpHistory = xpRows.map((row) => ({
    id: row.id,
    amount: num(row.amount),
    action: row.action,
    description: row.description,
    created_at: iso(row.created_at),
  }));

  const earnedRows = await sql`
    SELECT ua.id AS earned_id, ua.earned_at, ua.public_id, ua.credential_id,
           ua.recipient_name, ua.status AS earned_status, ua.achievement_id,
           a.slug, a.title, a.description, a.icon, a.category, a.difficulty,
           a.xp_bonus, a.condition_type, a.condition_value, a.how_to_earn,
           a.is_active AS achievement_is_active
    FROM learning_userachievement ua
    JOIN learning_achievement a ON a.id = ua.achievement_id
    WHERE ua.user_id = ${userId}
  `;
  const earnedRecords = new Map<number, Row>();
  for (const row of earnedRows) {
    if (row.achievement_is_active) earnedRecords.set(num(row.achievement_id), row);
  }

  const achievementRows = await sql`
    SELECT id, slug, title, description, icon, category, difficulty, xp_bonus,
           condition_type, condition_value, how_to_earn
    FROM learning_achievement
    WHERE is_active = true
    ORDER BY id
  `;

  const completedCourseRows = await sql`
    SELECT DISTINCT en.course_id, c.slug,
           EXISTS (
             SELECT 1 FROM learning_project pr WHERE pr.track_id = c.track_id
           ) AS has_projects
    FROM learning_enrollment en
    JOIN learning_course c ON c.id = en.course_id
    WHERE en.user_id = ${userId} AND en.status = 'completed'
  `;
  const completedCourseSlugs = new Set(
    completedCourseRows.map((row) => String(row.slug)),
  );
  const projectCourseCount = completedCourseRows.filter(
    (row) => row.has_projects && row.course_id != null,
  ).length;

  const solvedChallengeRows = await sql`
    SELECT DISTINCT cs.challenge_id, ch.topic
    FROM learning_challengesubmission cs
    JOIN learning_challenge ch ON ch.id = cs.challenge_id
    WHERE cs.user_id = ${userId} AND cs.status = 'correct'
  `;
  const solvedChallengeIds = new Set(
    solvedChallengeRows.map((row) => num(row.challenge_id)),
  );
  const solvedChallengeTopics = solvedChallengeRows.map((row) =>
    String(row.topic ?? ""),
  );

  const chapterRows = await sql`
    SELECT EXISTS (
      SELECT 1
      FROM learning_chapter ch
      WHERE ch.is_active = true
        AND EXISTS (
          SELECT 1 FROM learning_lesson l
          WHERE l.chapter_id = ch.id AND l.is_active = true
        )
        AND NOT EXISTS (
          SELECT 1 FROM learning_lesson l
          WHERE l.chapter_id = ch.id
            AND l.is_active = true
            AND NOT EXISTS (
              SELECT 1 FROM learning_lessonprogress lp
              WHERE lp.user_id = ${userId}
                AND lp.lesson_id = l.id
                AND lp.status IN ('completed', 'mastered')
            )
        )
    ) AS chapter_completed
  `;
  const chapterCompleted = Boolean(chapterRows[0]?.chapter_completed);

  const anyActivity =
    lessonsCompleted > 0 || uniqueExercisesSolved > 0 || solvedChallengeIds.size > 0;

  const achievements: Row[] = [];
  let nextBadge: Row | null = null;
  let nextBadgeRatio = -1;

  for (const achievement of achievementRows) {
    const record = earnedRecords.get(num(achievement.id));
    const condition = String(achievement.condition_type ?? "");
    const value = String(achievement.condition_value ?? "");
    let current = 0;
    let target = 1;

    if (condition === "lesson_complete") {
      current = lessonsCompleted;
      target = Math.max(1, intOr(value || "1", 1));
    } else if (condition === "chapter_complete") {
      current = chapterCompleted ? 1 : 0;
      target = 1;
    } else if (condition === "course_complete" || condition === "project_course_complete") {
      if (condition === "course_complete" && value && !/^\d+$/.test(value)) {
        current = completedCourseSlugs.has(value) ? 1 : 0;
        target = 1;
      } else if (condition === "project_course_complete") {
        current = projectCourseCount;
        target = Math.max(1, intOr(value || "1", 1));
      } else {
        current = completedCourseSlugs.size;
        target = Math.max(1, intOr(value || "1", 1));
      }
    } else if (condition === "exercise_correct_count") {
      current = uniqueExercisesSolved;
      target = Math.max(1, intOr(value || "1", 1));
    } else if (condition === "challenge_count") {
      current = solvedChallengeIds.size;
      target = Math.max(1, intOr(value || "1", 1));
    } else if (condition === "challenge_topic_count") {
      const sep = value.indexOf(":");
      const topic = sep === -1 ? value : value.slice(0, sep);
      const count = sep === -1 ? "" : value.slice(sep + 1);
      current = solvedChallengeTopics.reduce((total, solvedTopic) => {
        const matches =
          Boolean(topic) && solvedTopic.toLowerCase().includes(topic.toLowerCase());
        return total + (matches ? 1 : 0);
      }, 0);
      target = Math.max(1, intOr(count || "1", 1));
    } else if (condition === "streak_n" || condition === "streak_7") {
      current = streakDays;
      target = condition === "streak_7" ? 7 : Math.max(1, intOr(value || "1", 1));
    } else if (condition === "first_activity") {
      current = anyActivity ? 1 : 0;
      target = 1;
    } else if (condition === "account") {
      current = 1;
      target = 1;
    }

    const category = String(achievement.category ?? "");
    const difficulty = String(achievement.difficulty ?? "");
    const xpBonus = num(achievement.xp_bonus);
    achievements.push({
      id: achievement.id,
      slug: achievement.slug,
      title: achievement.title,
      description: achievement.description,
      icon: achievement.icon,
      category: achievement.category,
      category_label: categoryLabel(String(achievement.slug ?? ""), category),
      difficulty: achievement.difficulty,
      difficulty_label: difficultyLabel(difficulty),
      how_to_earn: achievement.how_to_earn,
      level_label: levelLabel(xpBonus),
      xp_bonus: xpBonus,
      earned: record != null,
      earned_at: record ? iso(record.earned_at) : null,
      public_id: record?.public_id ?? null,
      credential_id: record?.credential_id ?? null,
      recipient_name: record?.recipient_name ?? null,
      verification_url: record
        ? verificationUrl(c.env, record.credential_id)
        : null,
      status: record?.earned_status ?? null,
      progress: {
        current: Math.min(current, target),
        target,
        complete: current >= target,
      },
    });

    if (record == null && current > 0 && current < target) {
      const ratio = target > 0 ? current / target : 0;
      if (nextBadge == null || ratio > nextBadgeRatio) {
        nextBadgeRatio = ratio;
        nextBadge = {
          slug: achievement.slug,
          title: achievement.title,
          description: achievement.description,
          how_to_earn: achievement.how_to_earn,
          difficulty: achievement.difficulty,
          difficulty_label: difficultyLabel(difficulty),
          progress: { current, target },
        };
      }
    }
  }

  const skillRows = await sql`
    SELECT us.id, s.name, s.category, us.proficiency, s.icon
    FROM learning_userskill us
    JOIN learning_skill s ON s.id = us.skill_id
    WHERE us.user_id = ${userId}
    ORDER BY us.proficiency DESC
  `;
  const skills = skillRows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    proficiency: num(row.proficiency),
    icon: row.icon,
  }));

  const certificationRows = await sql`
    SELECT uc.id, cert.title, t.title AS track_title, uc.credential_id, uc.earned_at
    FROM learning_usercertification uc
    JOIN learning_certification cert ON cert.id = uc.certification_id
    JOIN learning_careertrack t ON t.id = cert.track_id
    WHERE uc.user_id = ${userId}
    ORDER BY uc.earned_at DESC
  `;
  const certifications = certificationRows.map((row) => ({
    id: row.id,
    title: row.title,
    track_title: row.track_title,
    credential_id: row.credential_id,
    earned_at: iso(row.earned_at),
  }));

  const activeEnrollmentRows = await sql`
    SELECT en.id, c.slug AS course_slug, c.title AS course_title,
           t.title AS track_title, en.enrolled_at,
           (SELECT count(*) FROM learning_lesson l
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE ch.course_id = c.id
               AND ch.is_active = true
               AND l.is_active = true)::int AS total_lessons,
           (SELECT count(*) FROM learning_lessonprogress lp
             JOIN learning_lesson l ON l.id = lp.lesson_id
             JOIN learning_chapter ch ON ch.id = l.chapter_id
             WHERE lp.user_id = ${userId}
               AND ch.course_id = c.id
               AND ch.is_active = true
               AND l.is_active = true
               AND lp.status IN ('completed', 'mastered'))::int AS completed_lessons
    FROM learning_enrollment en
    JOIN learning_course c ON c.id = en.course_id
    JOIN learning_careertrack t ON t.id = c.track_id
    WHERE en.user_id = ${userId} AND en.status = 'active'
    ORDER BY en.enrolled_at DESC
    LIMIT 5
  `;
  const activeEnrollments = activeEnrollmentRows.map((row) => {
    const total = num(row.total_lessons);
    const completed = num(row.completed_lessons);
    return {
      id: row.id,
      course_slug: row.course_slug,
      course_title: row.course_title,
      track_title: row.track_title,
      progress_percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
      enrolled_at: iso(row.enrolled_at),
    };
  });

  const leaderboardRows = await sql`
    SELECT p.user_id, u.username, p.xp_points
    FROM learning_userprofile p
    JOIN auth_user u ON u.id = p.user_id
    ORDER BY p.xp_points DESC, p.id ASC
    LIMIT 5
  `;
  const rankRows = await sql`
    SELECT count(*)::int AS count
    FROM learning_userprofile
    WHERE xp_points > ${xpPoints}
       OR (xp_points = ${xpPoints} AND id < ${profileId})
  `;
  const leaderboardRank = num(rankRows[0]?.count) + 1;

  return c.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      date_joined: iso(user.date_joined),
    },
    profile: {
      avatar: avatarUrl(c.env, hasProfile ? user.avatar : ""),
      bio: hasProfile ? user.bio : "",
      location: hasProfile ? user.location : "",
      role: hasProfile ? user.role : "student",
      website_url: hasProfile ? user.website_url : "",
      xp_points: xpPoints,
      streak_days: streakDays,
      longest_streak: hasProfile ? num(user.longest_streak) : 0,
      level: hasProfile ? num(user.level) : 1,
      is_profile_public: hasProfile ? Boolean(user.is_profile_public) : true,
      show_badges: hasProfile ? Boolean(user.show_badges) : true,
      show_activity: hasProfile ? Boolean(user.show_activity) : true,
      show_courses: hasProfile ? Boolean(user.show_courses) : true,
      notification_preferences: hasProfile ? (user.notification_preferences ?? {}) : {},
      last_active_at: hasProfile ? iso(user.last_active_at) : null,
    },
    stats: {
      total_enrollments: num(enrollmentStats.total),
      active_enrollments: num(enrollmentStats.active),
      completed_courses: num(enrollmentStats.completed),
      total_attempts: num(attemptStats.total),
      correct_attempts: num(attemptStats.correct),
      unique_exercises_solved: uniqueExercisesSolved,
      lessons_completed: lessonsCompleted,
      lessons_in_progress: num(lessonStats.in_progress),
      achievements_earned: earnedRows.length,
      total_achievements: achievementRows.length,
    },
    xp_breakdown: xpBreakdown,
    xp_history: xpHistory,
    achievements,
    next_badge: nextBadge,
    skills,
    certifications,
    active_enrollments: activeEnrollments,
    leaderboard_snapshot: {
      rank: leaderboardRank,
      entries: leaderboardRows.map((row, index) => ({
        rank: index + 1,
        user_id: row.user_id,
        username: row.username,
        xp_points: num(row.xp_points),
      })),
    },
  });
});

/** Resolve a public profile by username (case-insensitive). */
async function findPublicProfile(c: any, username: string): Promise<Row | null> {
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT u.id, u.username, u.first_name, u.last_name, u.date_joined,
           p.id AS profile_id, p.avatar, p.bio, p.location, p.github_url,
           p.linkedin_url, p.website_url, p.xp_points, p.streak_days,
           p.longest_streak, p.level, p.is_profile_public, p.show_badges,
           p.show_courses, p.show_activity
    FROM auth_user u
    JOIN learning_userprofile p ON p.user_id = u.id
    WHERE lower(u.username) = lower(${username})
    LIMIT 1
  `;
  const profile = rows[0];
  if (!profile || !profile.is_profile_public) return null;
  return profile;
}

/**
 * GET /api/users/:username/
 * Shareable public profile honouring the owner's privacy switches.
 */
users.get("/users/:username/", async (c) => {
  const parsed = usernameSchema.safeParse(c.req.param("username"));
  if (!parsed.success) return c.json({ detail: "Profile not found." }, 404);
  const profile = await findPublicProfile(c, parsed.data);
  if (!profile) return c.json({ detail: "Profile not found." }, 404);

  const sql = getSql(c.env);
  const profileUserId = num(profile.id);

  const completedRows = await sql`
    SELECT c.id AS course_id, c.slug AS course_slug,
           t.id AS track_id, t.slug AS track_slug, t.title AS track_title
    FROM learning_enrollment en
    JOIN learning_course c ON c.id = en.course_id
    JOIN learning_careertrack t ON t.id = c.track_id
    WHERE en.user_id = ${profileUserId} AND en.status = 'completed'
    ORDER BY en.enrolled_at DESC
  `;

  const tracksCompleted: Row[] = [];
  if (profile.show_courses) {
    const seen = new Set<number>();
    for (const row of completedRows) {
      const trackId = num(row.track_id);
      if (seen.has(trackId)) continue;
      seen.add(trackId);
      tracksCompleted.push({ slug: row.track_slug, title: row.track_title });
    }
  }

  let badges: Row[] = [];
  if (profile.show_badges) {
    const badgeRows = await sql`
      SELECT a.slug, a.title, a.description, a.icon, a.category, a.difficulty,
             ua.earned_at, ua.credential_id
      FROM learning_userachievement ua
      JOIN learning_achievement a ON a.id = ua.achievement_id
      WHERE ua.user_id = ${profileUserId}
        AND ua.status = 'active'
        AND a.is_active = true
      ORDER BY ua.earned_at DESC
    `;
    badges = badgeRows.map((row) => ({
      slug: row.slug,
      title: row.title,
      description: row.description,
      icon: row.icon,
      category: row.category,
      difficulty: row.difficulty,
      earned_at: iso(row.earned_at),
      verification_url: verificationUrl(c.env, row.credential_id),
    }));
  }

  let activity: Row[] = [];
  if (profile.show_activity) {
    const recent = await sql`
      SELECT amount, action, description, created_at
      FROM learning_xptransaction
      WHERE user_id = ${profileUserId}
      ORDER BY created_at DESC
      LIMIT 8
    `;
    activity = recent
      .filter((row) => Boolean(row.description))
      .map((row) => ({
        amount: num(row.amount),
        action: row.action,
        description: row.description,
        created_at: iso(row.created_at),
      }));
  }

  return c.json({
    username: profile.username,
    display_name: displayName(profile),
    avatar: avatarUrl(c.env, profile.avatar),
    bio: profile.bio,
    location: profile.location,
    joined_at: iso(profile.date_joined),
    github_url: profile.github_url,
    linkedin_url: profile.linkedin_url,
    website_url: profile.website_url,
    stats: {
      level: num(profile.level),
      xp_points: num(profile.xp_points),
      streak_days: num(profile.streak_days),
      longest_streak: num(profile.longest_streak),
      courses_completed: completedRows.length,
      badges_earned: badges.length,
    },
    show_badges: Boolean(profile.show_badges),
    show_courses: Boolean(profile.show_courses),
    show_activity: Boolean(profile.show_activity),
    badges,
    tracks_completed: tracksCompleted,
    recent_activity: activity,
  });
});

interface FollowTarget {
  id: number;
  isProfilePublic: boolean;
}

async function findFollowTarget(c: any, username: string): Promise<FollowTarget | null> {
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT u.id, p.id AS profile_id, p.is_profile_public
    FROM auth_user u
    LEFT JOIN learning_userprofile p ON p.user_id = u.id
    WHERE lower(u.username) = lower(${username})
    LIMIT 1
  `;
  const target = rows[0];
  if (!target) return null;
  return {
    id: num(target.id),
    isProfilePublic: target.profile_id != null && Boolean(target.is_profile_public),
  };
}

/**
 * POST /api/users/:username/follow/    - follow
 * DELETE /api/users/:username/follow/ - unfollow
 */
users.post("/users/:username/follow/", requireAuth, async (c) => {
  const parsed = usernameSchema.safeParse(c.req.param("username"));
  if (!parsed.success) return c.json({ detail: "Not found." }, 404);

  const target = await findFollowTarget(c, parsed.data);
  if (!target) return c.json({ detail: "Not found." }, 404);

  const userId = Number(c.get("userId"));
  if (target.id === userId) {
    return c.json({ detail: "You cannot follow yourself." }, 400);
  }
  if (!target.isProfilePublic) {
    return c.json({ detail: "Profile not found." }, 404);
  }

  const sql = getSql(c.env);
  await sql`
    INSERT INTO learning_follow (follower_id, following_id, created_at)
    VALUES (${userId}, ${target.id}, now())
    ON CONFLICT DO NOTHING
  `;

  const followerCountRows = await sql`
    SELECT count(*)::int AS count FROM learning_follow WHERE following_id = ${target.id}
  `;
  const followingCountRows = await sql`
    SELECT count(*)::int AS count FROM learning_follow WHERE follower_id = ${userId}
  `;

  return c.json({
    following: true,
    followers_count: num(followerCountRows[0]?.count),
    following_count: num(followingCountRows[0]?.count),
  });
});

users.delete("/users/:username/follow/", requireAuth, async (c) => {
  const parsed = usernameSchema.safeParse(c.req.param("username"));
  if (!parsed.success) return c.json({ detail: "Not found." }, 404);

  const target = await findFollowTarget(c, parsed.data);
  if (!target) return c.json({ detail: "Not found." }, 404);

  const userId = Number(c.get("userId"));
  if (target.id === userId) {
    return c.json({ detail: "You cannot follow yourself." }, 400);
  }
  if (!target.isProfilePublic) {
    return c.json({ detail: "Profile not found." }, 404);
  }

  const sql = getSql(c.env);
  await sql`
    DELETE FROM learning_follow
    WHERE follower_id = ${userId} AND following_id = ${target.id}
  `;

  const followerCountRows = await sql`
    SELECT count(*)::int AS count FROM learning_follow WHERE following_id = ${target.id}
  `;
  const followingCountRows = await sql`
    SELECT count(*)::int AS count FROM learning_follow WHERE follower_id = ${userId}
  `;

  return c.json({
    following: false,
    followers_count: num(followerCountRows[0]?.count),
    following_count: num(followingCountRows[0]?.count),
  });
});

function parseLimit(c: any): number {
  const parsed = limitQuery.safeParse({ limit: c.req.query("limit") });
  if (!parsed.success) return 25;
  return parsed.data.limit ?? 25;
}

function followSummary(env: AppEnv["Bindings"], row: Row): Row {
  return {
    username: row.username,
    display_name: displayName(row),
    avatar: avatarUrl(env, row.avatar),
    headline: row.headline ?? "",
  };
}

/** GET /api/users/:username/followers/ - bounded page of public followers. */
users.get("/users/:username/followers/", async (c) => {
  const parsed = usernameSchema.safeParse(c.req.param("username"));
  if (!parsed.success) return c.json({ detail: "Profile not found." }, 404);
  const profile = await findPublicProfile(c, parsed.data);
  if (!profile) return c.json({ detail: "Profile not found." }, 404);

  const sql = getSql(c.env);
  const limit = parseLimit(c);
  const targetId = num(profile.id);

  const countRows = await sql`
    SELECT count(*)::int AS count
    FROM learning_follow f
    JOIN learning_userprofile p ON p.user_id = f.follower_id
    WHERE f.following_id = ${targetId} AND p.is_profile_public = true
  `;

  const rows = await sql`
    SELECT u.username, u.first_name, u.last_name, p.avatar, pf.headline
    FROM learning_follow f
    JOIN auth_user u ON u.id = f.follower_id
    JOIN learning_userprofile p ON p.user_id = u.id
    LEFT JOIN learning_portfolio pf ON pf.user_id = u.id
    WHERE f.following_id = ${targetId} AND p.is_profile_public = true
    ORDER BY f.created_at DESC
    LIMIT ${limit}
  `;

  return c.json({
    count: num(countRows[0]?.count),
    results: rows.map((row) => followSummary(c.env, row)),
  });
});

/** GET /api/users/:username/following/ - bounded page of public follows. */
users.get("/users/:username/following/", async (c) => {
  const parsed = usernameSchema.safeParse(c.req.param("username"));
  if (!parsed.success) return c.json({ detail: "Profile not found." }, 404);
  const profile = await findPublicProfile(c, parsed.data);
  if (!profile) return c.json({ detail: "Profile not found." }, 404);

  const sql = getSql(c.env);
  const limit = parseLimit(c);
  const targetId = num(profile.id);

  const countRows = await sql`
    SELECT count(*)::int AS count
    FROM learning_follow f
    JOIN learning_userprofile p ON p.user_id = f.following_id
    WHERE f.follower_id = ${targetId} AND p.is_profile_public = true
  `;

  const rows = await sql`
    SELECT u.username, u.first_name, u.last_name, p.avatar, pf.headline
    FROM learning_follow f
    JOIN auth_user u ON u.id = f.following_id
    JOIN learning_userprofile p ON p.user_id = u.id
    LEFT JOIN learning_portfolio pf ON pf.user_id = u.id
    WHERE f.follower_id = ${targetId} AND p.is_profile_public = true
    ORDER BY f.created_at DESC
    LIMIT ${limit}
  `;

  return c.json({
    count: num(countRows[0]?.count),
    results: rows.map((row) => followSummary(c.env, row)),
  });
});

/** POST /api/account/deletion-request/ — records deletion request for admin review. */
users.post("/account/deletion-request/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    UPDATE learning_userprofile
    SET deletion_requested_at = COALESCE(deletion_requested_at, now()),
        updated_at = now()
    WHERE user_id = ${userId}
    RETURNING deletion_requested_at
  `;
  const requestedAt = rows[0]?.deletion_requested_at
    ? new Date(rows[0].deletion_requested_at).toISOString()
    : new Date().toISOString();

  await sql`
    INSERT INTO learning_authenticationauditlog (user_id, event, identifier, metadata, created_at)
    SELECT u.id, 'profile_updated', u.username, '{"deletion_requested": true}'::jsonb, now()
    FROM auth_user u
    WHERE u.id = ${userId}
  `.catch(() => undefined);

  return c.json({
    detail:
      "Your deletion request was recorded. Our team reviews these requests; your account and data stay intact until then.",
    requested_at: requestedAt,
  });
});

export default users;
