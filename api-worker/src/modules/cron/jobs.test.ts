import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Env } from "../../types";

const mockSql = vi.fn();
const mockSendEmail = vi.fn();

vi.mock("../../database/client", () => ({
  getSql: () => mockSql,
}));

vi.mock("../auth/email", () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

import {
  escapeHtml,
  publishScheduledCourses,
  sendDigestEmails,
  sendReminders,
  runScheduledJob,
} from "./jobs";

const TEST_ENV: Env = {
  AUTH_SECRET: "test-secret-key-at-least-32-characters-long",
  RESEND_API_KEY: "re_test_key",
  RESEND_FROM_EMAIL: "noreply@codeyaar.tech",
  RESEND_FROM_NAME: "Code Yaar",
  FRONTEND_URL: "https://codeyaar.tech",
  SITE_URL: "https://codeyaar.tech",
  ENVIRONMENT: "test",
};

describe("cron jobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("escapes HTML special characters in email content", () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'y'`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;",
    );
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
  });

  it("publishes due courses with content and blocks empty draft courses", async () => {
    mockSql
      .mockResolvedValueOnce([
        { id: 1, slug: "ready-course", title: "Ready", has_content: true },
        { id: 2, slug: "empty-course", title: "Empty", has_content: false },
      ])
      .mockResolvedValueOnce([{ id: 1 }]);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await publishScheduledCourses(TEST_ENV);
    warnSpy.mockRestore();

    expect(res).toEqual({ published: 1, blocked: 1 });
    expect(mockSql).toHaveBeenCalledTimes(2);
    const updateQuery = String(mockSql.mock.calls[1]?.[0]?.join(" ") ?? "");
    expect(updateQuery).toContain("published_at = now()");
    expect(updateQuery).toContain("publish_at = NULL");
  });

  it("sends daily digest emails with escaped HTML and logs idempotency key", async () => {
    mockSql
      .mockResolvedValueOnce([
        { id: 10, email: "alice@example.com", username: "alice", first_name: "<b>Alice</b>" },
      ])
      .mockResolvedValueOnce([]) // no existing email log
      .mockResolvedValueOnce([
        { id: 99, title: "Badge <Unlocked>", body: "You earned \"Hero\"", link: "/achievements" },
      ])
      .mockResolvedValueOnce([]); // insert email log

    mockSendEmail.mockResolvedValueOnce({ ok: true, id: "email-1" });

    const res = await sendDigestEmails(TEST_ENV, "daily");
    expect(res).toEqual({ sent: 1, targeted: 1 });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);

    const payload = mockSendEmail.mock.calls[0]?.[1] as { html: string; subject: string };
    expect(payload.subject).toBe("Your Code Yaar daily digest");
    expect(payload.html).toContain("&lt;b&gt;Alice&lt;/b&gt;");
    expect(payload.html).toContain("Badge &lt;Unlocked&gt;");
    expect(payload.html).toContain("You earned &quot;Hero&quot;");
    expect(payload.html).toContain("https://codeyaar.tech/achievements");
  });

  it("skips digest emails when already logged for today", async () => {
    mockSql
      .mockResolvedValueOnce([
        { id: 10, email: "alice@example.com", username: "alice", first_name: "Alice" },
      ])
      .mockResolvedValueOnce([{ id: 500 }]); // already sent/logged today

    const res = await sendDigestEmails(TEST_ENV, "weekly");
    expect(res).toEqual({ sent: 0, targeted: 0 });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("sends idempotent competition deadline reminders with escaped HTML", async () => {
    mockSql
      .mockResolvedValueOnce([
        {
          competition_id: 7,
          slug: "hack-2026",
          title: "Hack <2026>",
          registration_deadline: "2026-12-27T00:00:00Z",
          user_id: 42,
          email: "dev@example.com",
        },
      ])
      .mockResolvedValueOnce([]) // no existing email log
      .mockResolvedValueOnce([{ id: 77 }]) // inserted notification
      .mockResolvedValueOnce([]) // inserted email log
      .mockResolvedValueOnce([]) // starting soon
      .mockResolvedValueOnce([]); // submission deadline

    mockSendEmail.mockResolvedValueOnce({ ok: true, id: "email-2" });

    const res = await sendReminders(TEST_ENV);
    expect(res).toEqual({ sent: 1, targeted: 1 });
    const payload = mockSendEmail.mock.calls[0]?.[1] as { html: string };
    expect(payload.html).toContain("Hack &lt;2026&gt;");
    expect(payload.html).toContain("https://codeyaar.tech/competitions/hack-2026");
  });

  it("isolates daily cron job errors so reminders still run when digest throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    mockSql
      .mockRejectedValueOnce(new Error("digest db failure")) // sendDigestEmails fails
      .mockResolvedValueOnce([]) // sendReminders: regClosing
      .mockResolvedValueOnce([]) // sendReminders: startingSoon
      .mockResolvedValueOnce([]); // sendReminders: subClosing

    await runScheduledJob("0 9 * * *", TEST_ENV);

    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith("[cron] competition reminders: 0/0");
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("warns safely on unhandled cron expressions", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await runScheduledJob("0 0 1 1 *", TEST_ENV);
    expect(warnSpy).toHaveBeenCalledWith("[cron] unhandled schedule: 0 0 1 1 *");
    warnSpy.mockRestore();
  });
});
