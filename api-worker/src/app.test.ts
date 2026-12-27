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
});
