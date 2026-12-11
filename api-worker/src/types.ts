export interface Env {
  /** Cloudflare Hyperdrive binding (preferred). */
  HYPERDRIVE?: Hyperdrive;
  /** Raw connection string fallback for local dev / no-Hyperdrive envs. */
  DATABASE_URL?: string;
  /** When "true", bypass Hyperdrive and dial DATABASE_URL directly (diagnostics). */
  DIRECT_DB?: string;
  /** Cloudflare R2 bucket for avatars, course/project media, and certificates. */
  R2_BUCKET?: R2Bucket;
  /** Optional public CDN base URL for R2 objects (e.g. https://media.codeyaar.tech). */
  MEDIA_URL?: string;
  /** External HTTPS code-execution sandbox runner. */
  SANDBOX_RUNNER_URL?: string;
  SANDBOX_RUNNER_TOKEN?: string;
  AUTH_SECRET: string;
  RESEND_API_KEY: string;
  RESEND_FROM_EMAIL: string;
  RESEND_FROM_NAME: string;
  FRONTEND_URL: string;
  /** Public backend origin used to build absolute media URLs (Django parity). */
  BACKEND_URL?: string;
  /** Public site origin used for shareable verification links. */
  SITE_URL?: string;
  ENVIRONMENT: string;
  ACCESS_TOKEN_TTL_MINUTES?: string;
  REFRESH_TOKEN_TTL_DAYS?: string;
  AUTH_REFRESH_COOKIE_NAME?: string;
  AUTH_REQUIRE_EMAIL_VERIFICATION?: string;
  ALLOWED_ORIGINS?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { userId?: number; role?: string; isSuperuser?: boolean };
};
