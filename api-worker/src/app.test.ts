import { describe, expect, it } from "vitest";
import app from "./app";
import type { Env } from "./types";
import {
  signAccessToken,
  verifyAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "./modules/auth/jwt";
import { buildMediaUrl } from "./storage/r2";
import { qrSvgDataUrl, renderCertificatePdf } from "./modules/certificates/pdf";
import { normalizeRole } from "./modules/users/shared";
import { buildPublishChecklist } from "./modules/admin/studio";
import {
  serializeAdminCourse,
  serializeAdminEnrollment,
  serializeAdminLesson,
  serializeAdminStudent,
  serializeAdminTrack,
} from "./modules/admin/routes";
import { serializeAchievement } from "./modules/gamification/routes";
import {
  adjacentLessons,
  exerciseList,
  serializeExerciseDetail,
} from "./modules/courses/routes";

const TEST_ENV: Env = {
  AUTH_SECRET: "test-secret-key-at-least-32-characters-long",
  RESEND_API_KEY: "re_replace_me",
  RESEND_FROM_EMAIL: "noreply@codeyaar.tech",
  RESEND_FROM_NAME: "Code Yaar",
  FRONTEND_URL: "http://localhost:3000",
  BACKEND_URL: "https://api.codeyaar.tech",
  ENVIRONMENT: "development",
};

describe("api-worker Phase 0 & 1", () => {
  it("normalizes lesson exercise IDs to numbers", () => {
    expect(exerciseList({
      id: "93",
      title: "Role of CSS",
      slug: "role-of-css",
      exercise_type: "multiple_choice",
      difficulty: "easy",
      language: "none",
      xp_reward: "25",
      order: "1",
      hint_count: "0",
    })).toMatchObject({ id: 93, xp_reward: 25, order: 1, hint_count: 0 });
  });

  it("serializes public exercise details without revealing grading data", () => {
    const detail = serializeExerciseDetail(
      {
        id: "93",
        title: "Choose an answer",
        slug: "choose-an-answer",
        exercise_type: "output_prediction",
        difficulty: "easy",
        language: "none",
        lesson_title: "Lesson",
        chapter_title: "Chapter",
        choices: [{ id: "a", text: "Choice A", is_correct: true }],
        expected_output: "private expected answer",
        xp_reward: "25",
        max_attempts: 0,
        order: "1",
        test_cases: [{ expected_output: "private test" }],
        solution_code: "private solution",
      },
      [{ id: "7", content: "Try reading the prompt carefully.", order: "1", reveals_solution: false, xp_penalty: "0" }],
    );

    expect(detail).toMatchObject({
      id: 93,
      expected_output: "",
      choices: [{ id: "a", text: "Choice A" }],
      hints: [{ id: 7, content: "Try reading the prompt carefully.", order: 1 }],
    });
    expect(detail.choices[0]).not.toHaveProperty("is_correct");
    expect(detail).not.toHaveProperty("test_cases");
    expect(detail).not.toHaveProperty("solution_code");
  });

  it("returns adjacent lessons correctly at course boundaries", () => {
    const lessons = [{ id: 1 }, { id: 2 }, { id: 3 }];

    expect(adjacentLessons(lessons, 1)).toEqual({
      previous: null,
      next: lessons[1],
    });
    expect(adjacentLessons(lessons, 2)).toEqual({
      previous: lessons[0],
      next: lessons[2],
    });
    expect(adjacentLessons(lessons, 3)).toEqual({
      previous: lessons[1],
      next: null,
    });
    expect(adjacentLessons(lessons, 99)).toEqual({ previous: null, next: null });
  });

  it("rejects malformed exercise detail IDs without querying the database", async () => {
    const res = await app.request("/api/exercises/not-an-id/", {}, TEST_ENV);
    expect(res.status).toBe(404);
  });

  it("serializes achievement rows with deployed schema fields", () => {
    expect(serializeAchievement({
      id: 12,
      slug: "first-step",
      title: "First Step",
      description: "Complete a lesson",
      icon: "star",
      category: "course",
      difficulty: "beginner",
      xp_bonus: 50,
      condition_type: "lesson_complete",
      condition_value: "1",
      how_to_earn: "Finish one lesson.",
    })).toMatchObject({
      id: 12,
      slug: "first-step",
      difficulty: "beginner",
      difficulty_label: "Beginner",
      how_to_earn: "Finish one lesson.",
      earned: false,
      progress: null,
    });
  });
  it("normalizes stored roles to the frontend role contract", () => {
    expect(normalizeRole("admin")).toBe("administrator");
    expect(normalizeRole("mentor")).toBe("instructor");
    expect(normalizeRole("student")).toBe("student");
    expect(normalizeRole("student", true)).toBe("administrator");
  });
  it("serves /api/health/", async () => {
    const res = await app.request("/api/health/", {}, TEST_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; environment: string };
    expect(body.status).toBe("ok");
    expect(body.environment).toBe("development");
  });

  it("bootstraps CSRF cookie on GET /api/auth/csrf/", async () => {
    const res = await app.request("/api/auth/csrf/", {}, TEST_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { csrfToken: string };
    expect(body.csrfToken.length).toBeGreaterThanOrEqual(16);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`csrftoken=${body.csrfToken}`);
  });

  it("enforces double-submit CSRF on /api/auth/logout/ and /api/auth/token/refresh/", async () => {
    const noCsrfLogout = await app.request(
      "/api/auth/logout/",
      { method: "POST" },
      TEST_ENV,
    );
    expect(noCsrfLogout.status).toBe(403);

    const validLogout = await app.request(
      "/api/auth/logout/",
      {
        method: "POST",
        headers: {
          Cookie: "csrftoken=abc123tokenvalue",
          "X-CSRFToken": "abc123tokenvalue",
        },
      },
      TEST_ENV,
    );
    expect(validLogout.status).toBe(200);

    const noCookieRefresh = await app.request(
      "/api/auth/token/refresh/",
      {
        method: "POST",
        headers: {
          Cookie: "csrftoken=abc123tokenvalue",
          "X-CSRFToken": "abc123tokenvalue",
        },
      },
      TEST_ENV,
    );
    expect(noCookieRefresh.status).toBe(401);
  });

  it("requires auth on /api/auth/change-password/ and /api/account/deletion-request/", async () => {
    const cp = await app.request(
      "/api/auth/change-password/",
      { method: "POST", body: "{}" },
      TEST_ENV,
    );
    expect(cp.status).toBe(401);

    const dr = await app.request(
      "/api/account/deletion-request/",
      { method: "POST" },
      TEST_ENV,
    );
    expect(dr.status).toBe(401);
  });

  it("signs and verifies access and refresh JWTs separately", async () => {
    const access = await signAccessToken(TEST_ENV, {
      sub: "42",
      role: "student",
      email_verified: true,
      is_superuser: false,
    });
    const verifiedAccess = await verifyAccessToken(TEST_ENV, access);
    expect(verifiedAccess?.sub).toBe("42");
    expect(verifiedAccess?.role).toBe("student");
    expect(await verifyRefreshToken(TEST_ENV, access)).toBeNull();

    const refresh = await signRefreshToken(TEST_ENV, "42");
    const verifiedRefresh = await verifyRefreshToken(TEST_ENV, refresh.token);
    expect(verifiedRefresh?.sub).toBe("42");
    expect(verifiedRefresh?.jti).toBe(refresh.jti);
    expect(await verifyAccessToken(TEST_ENV, refresh.token)).toBeNull();
  });

  it("resolves R2 media URLs cleanly", () => {
    expect(buildMediaUrl(TEST_ENV, "avatars/1.png")).toBe(
      "https://api.codeyaar.tech/media/avatars/1.png",
    );
    expect(
      buildMediaUrl(
        { ...TEST_ENV, MEDIA_URL: "https://cdn.codeyaar.tech" },
        "/avatars/1.png",
      ),
    ).toBe("https://cdn.codeyaar.tech/avatars/1.png");
    expect(buildMediaUrl(TEST_ENV, "https://example.com/a.png")).toBe(
      "https://example.com/a.png",
    );
  });

  it("requires auth on Phase 2 personal endpoints", async () => {
    for (const path of [
      "/api/enrollments/",
      "/api/lesson-progress/",
      "/api/attempts/",
      "/api/xp/",
      "/api/progress/",
      "/api/my-achievements/",
      "/api/my-certifications/",
      "/api/my-skills/",
    ]) {
      const res = await app.request(path, {}, TEST_ENV);
      expect(res.status).toBe(401);
    }
  });

  it("requires auth on Phase 3 sandbox and practical endpoints", async () => {
    for (const [method, path] of [
      ["POST", "/api/execute/"],
      ["GET", "/api/practical-progress/"],
      ["GET", "/api/practical-bookmarks/"],
      ["POST", "/api/challenges/sample/run/"],
      ["POST", "/api/challenges/sample/submit/"],
    ] as const) {
      const res = await app.request(path, { method }, TEST_ENV);
      expect(res.status).toBe(401);
    }
  });

  it("requires auth on Phase 4 notifications, avatar, portfolio, and competition endpoints", async () => {
    for (const [method, path] of [
      ["GET", "/api/notifications/"],
      ["GET", "/api/notifications/unread-count/"],
      ["POST", "/api/notifications/read-all/"],
      ["GET", "/api/notifications/preferences/"],
      ["PATCH", "/api/profile/preferences/"],
      ["POST", "/api/profile/avatar/"],
      ["GET", "/api/portfolio/me/"],
      ["POST", "/api/portfolio/publish/"],
      ["GET", "/api/portfolio/projects/"],
      ["GET", "/api/competitions/mine/"],
      ["POST", "/api/competitions/demo/register/"],
    ] as const) {
      const res = await app.request(path, { method }, TEST_ENV);
      expect(res.status).toBe(401);
    }
  });

  it("requires auth on Phase 5 certificate endpoints and renders PDF + QR", async () => {
    for (const [method, path] of [
      ["GET", "/api/me/certificates/"],
      ["GET", "/api/courses/python-101/certificate/eligibility/"],
      ["POST", "/api/courses/python-101/certificate/issue/"],
      ["GET", "/api/certificates/abc123/download/"],
    ] as const) {
      const res = await app.request(path, { method }, TEST_ENV);
      expect(res.status).toBe(401);
    }

    const qr = await qrSvgDataUrl("https://codeyaar.tech/verify/abc123");
    expect(qr.startsWith("data:image/svg+xml;utf8,")).toBe(true);

    const pdf = await renderCertificatePdf({
      public_id: "abc123",
      credential_id: "CY-2026-ABC123",
      student_name: "Ali Khan",
      course_title: "Python Foundations",
      issued_at: "2026-12-02T00:00:00Z",
      final_score: 95,
      verification_url: "https://codeyaar.tech/verify/abc123",
    });
    expect(pdf.length).toBeGreaterThan(500);
    // %PDF header
    expect(String.fromCharCode(...pdf.slice(0, 4))).toBe("%PDF");
  });

  it("mounts the admin API and protects it before any database work", async () => {
    const res = await app.request("/api/admin/dashboard/stats/", {}, TEST_ENV);
    expect(res.status).toBe(401);
  });

  it("denies admin APIs to an authenticated student before any database work", async () => {
    const token = await signAccessToken(TEST_ENV, {
      sub: "99",
      role: "student",
      is_superuser: false,
    });
    const res = await app.request(
      "/api/admin/dashboard/stats/",
      { headers: { Authorization: `Bearer ${token}` } },
      TEST_ENV,
    );
    expect(res.status).toBe(403);
  });
});

describe("admin list serializers match the frontend admin contract", () => {
  it("exposes learner identity and counts for students", () => {
    const row = serializeAdminStudent({
      id: "38", user_id: "51", username: "sara", email: "sara@example.com",
      first_name: "Sara", last_name: "Khan", enrollment_count: 3,
      completed_courses: 1, completed_lessons: "12", role: "student",
    });
    expect(row.id).toBe(38);
    expect(row.user_id).toBe(51);
    expect(row.full_name).toBe("Sara Khan");
    expect(row.enrollment_count).toBe(3);
    expect(row.completed_courses).toBe(1);
    expect(row.completed_lessons).toBe(12);
  });

  it("falls back to the username when a student has no name", () => {
    expect(serializeAdminStudent({ first_name: "", last_name: "", username: "learner" }).full_name)
      .toBe("learner");
  });

  it("exposes learner, course and track names plus progress for enrollments", () => {
    const row = serializeAdminEnrollment({
      id: "30", user_id: "2", first_name: "Ali", last_name: "Raza", email: "ali@example.com",
      course_id: "4", course_title: "Python Foundations", course_slug: "python-foundations",
      track_title: null, status: "active", total_lessons: 14, completed_lessons: 7,
    });
    expect(row.id).toBe(30);
    expect(row.user).toBe(2);
    expect(row.student_name).toBe("Ali Raza");
    expect(row.student_email).toBe("ali@example.com");
    expect(row.course).toBe(4);
    expect(row.course_title).toBe("Python Foundations");
    expect(row.track_title).toBe("");
    expect(row.progress_percentage).toBe(50);
  });

  it("reports 100% for a completed enrollment with no lessons", () => {
    expect(serializeAdminEnrollment({ status: "completed", total_lessons: 0, completed_lessons: 0 })
      .progress_percentage).toBe(100);
  });

  it("exposes course and track counts used by the admin tables", () => {
    const track = serializeAdminTrack({ id: "7", courses_count: "3", published_courses_count: "2" });
    expect(track.id).toBe(7);
    expect(track.courses_count).toBe(3);
    expect(track.published_courses_count).toBe(2);

    const course = serializeAdminCourse({
      id: "76", track_id: "17", chapter_count: "4", lesson_count: "18",
      exercise_count: "9", enrollment_count: "5", completed_enrollments: "1",
    });
    expect(course.track).toBe(17);
    expect(course.chapter_count).toBe(4);
    expect(course.enrollment_count).toBe(5);
    expect(course.completion_rate).toBe(20);
  });

  it("aliases lesson chapter and exercise count fields", () => {
    const lesson = serializeAdminLesson({
      id: "1", chapter_id: "3", chapter_title: "Basics",
      course_title: "Python Foundations", exercise_count: "2",
    });
    expect(lesson.id).toBe(1);
    expect(lesson.chapter).toBe(3);
    expect(lesson.chapter_title).toBe("Basics");
    expect(lesson.course_title).toBe("Python Foundations");
    expect(lesson.exercise_count).toBe(2);
  });
});


describe("buildPublishChecklist", () => {
  const lesson = (over: Record<string, unknown> = {}) => ({
    id: 1, title: "Intro", content_body: "Body", video_url: "", learning_objective: "Obj",
    is_active: true, exercises: [{ id: 1, is_active: true }], ...over,
  });
  const bundle = (chapters: unknown[]) => ({
    course: { title: "Course", description: "Desc" },
    chapters,
  });

  it("passes a complete published course with no issues", () => {
    const result = buildPublishChecklist(bundle([{ id: 1, lessons: [lesson()] }]));
    expect(result.ok).toBe(true);
    expect(result.blocking).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.counts).toMatchObject({ chapters: 1, lessons: 1, published_lessons: 1, exercises: 1 });
  });

  it("blocks publishing when there are no active lessons", () => {
    const result = buildPublishChecklist(bundle([{ id: 1, lessons: [lesson({ is_active: false })] }]));
    expect(result.ok).toBe(false);
    expect(result.blocking.map((b: { code: string }) => b.code)).toContain("no_active_lessons");
  });

  it("blocks an active lesson with no content, video or exercises", () => {
    const result = buildPublishChecklist(bundle([{ id: 1, lessons: [lesson({ content_body: "", exercises: [], learning_objective: "" })] }]));
    expect(result.ok).toBe(false);
    expect(result.blocking.map((b: { code: string }) => b.code)).toContain("lesson_missing_content");
    expect(result.warnings.map((w: { code: string }) => w.code)).toContain("lessons_missing_objective");
  });
});