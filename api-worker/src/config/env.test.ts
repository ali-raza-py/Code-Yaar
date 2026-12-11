import { describe, expect, it } from "vitest";
import { applicationBaseUrl } from "./env";
import type { Env } from "../types";

function env(overrides: Partial<Env> = {}): Env {
  return {
    AUTH_SECRET: "test-secret",
    RESEND_API_KEY: "test",
    RESEND_FROM_EMAIL: "test@example.com",
    RESEND_FROM_NAME: "Code Yaar",
    FRONTEND_URL: "http://localhost:3000",
    ENVIRONMENT: "development",
    ...overrides,
  };
}

describe("applicationBaseUrl", () => {
  it("uses localhost for development", () => {
    expect(applicationBaseUrl(env())).toBe("http://localhost:3000");
  });

  it("prefers APP_BASE_URL", () => {
    expect(applicationBaseUrl(env({
      APP_BASE_URL: "https://codeyaar.tech/",
      ENVIRONMENT: "production",
    }))).toBe("https://codeyaar.tech");
  });

  it("rejects HTTP in production", () => {
    expect(() => applicationBaseUrl(env({
      APP_BASE_URL: "http://codeyaar.tech",
      ENVIRONMENT: "production",
    }))).toThrow();
  });
});
