import type { AppEnv } from "../../types";

/**
 * Resend email transport for the Hono Worker.
 *
 * Mirrors the Django ResendEmailBackend: sends transactional mail through
 * Resend's REST API. Never logs the API key or message contents.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  html?: string;
  text?: string;
  from?: string;
}

export async function sendEmail(
  env: AppEnv["Bindings"],
  message: EmailMessage,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey || apiKey.startsWith("re_replace_me")) {
    return { ok: false, error: "resend_not_configured" };
  }
  const from = message.from ?? env.RESEND_FROM_EMAIL ?? "noreply@codeyaar.tech";
  const fromName = env.RESEND_FROM_NAME ?? "Code Yaar";
  const body = {
    from: `${fromName} <${from}>`,
    to: [message.to],
    subject: message.subject,
    ...(message.html ? { html: message.html } : {}),
    ...(message.text ? { text: message.text } : {}),
  };

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: unknown;
      message?: unknown;
    };
    if (!res.ok) {
      return { ok: false, error: String(json.message ?? res.status) };
    }
    return { ok: true, id: String(json.id ?? "") };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "request_failed" };
  }
}

/** Verification email body. */
export function verificationEmail(
  to: string,
  token: string,
  siteUrl: string,
): EmailMessage {
  const verifyUrl = `${siteUrl}/verify-email?token=${encodeURIComponent(token)}`;
  return {
    to,
    subject: "Confirm your email address",
    html: `
      <p>Hello,</p>
      <p>Click the button below to confirm your email address and unlock courses, competitions, and credentials on Code Yaar.</p>
      <p><a href="${verifyUrl}" style="background:#2563eb;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Confirm email address</a></p>
      <p>If you didn't sign up for Code Yaar, you can ignore this email.</p>
    `,
    text: `Confirm your email address: ${verifyUrl}`,
  };
}

/** Password reset email body. */
export function passwordResetEmail(
  to: string,
  token: string,
  siteUrl: string,
): EmailMessage {
  const resetUrl = `${siteUrl}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    to,
    subject: "Reset your Code Yaar password",
    html: `
      <p>Hello,</p>
      <p>Click the button below to reset your Code Yaar password.</p>
      <p><a href="${resetUrl}" style="background:#2563eb;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Reset password</a></p>
      <p>If you didn't request a reset, you can ignore this email.</p>
    `,
    text: `Reset your password: ${resetUrl}`,
  };
}
