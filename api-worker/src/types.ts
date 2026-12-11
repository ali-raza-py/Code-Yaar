export interface Env {
  /** Cloudflare Hyperdrive binding (preferred). */
  HYPERDRIVE?: Hyperdrive;
  /** Raw connection string fallback for local dev / no-Hyperdrive envs. */
  DATABASE_URL?: string;
  /** When "true", bypass Hyperdrive and dial DATABASE_URL directly (diagnostics). */
  DIRECT_DB?: string;
  AUTH_SECRET: string;
  AUTH_REFRESH_COOKIE_NAME?: string;
  AUTH_REQUIRE_EMAIL_VERIFICATION?: string;
  RESEND_API_KEY: string;
  RESEND_FROM_EMAIL: string;
  RESEND_FROM_NAME: string;
  FRONTEND_URL: string;
  /** Canonical application origin; preferred over legacy FRONTEND_URL/SITE_URL. */
  APP_BASE_URL?: string;
  /** Public backend origin used to build absolute media URLs (Django parity). */
  BACKEND_URL?: string;
  /** Public site origin used for shareable verification links. */
  SITE_URL?: string;
  ENVIRONMENT: string;
  ACCESS_TOKEN_TTL_MINUTES?: string;
  REFRESH_TOKEN_TTL_DAYS?: string;
  ALLOWED_ORIGINS?: string;
  R2_BUCKET?: R2Bucket;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { userId?: number; role?: string; isSuperuser?: boolean };
};
