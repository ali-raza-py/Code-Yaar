# Hono Worker Release Readiness

## Scope

The Hono Worker is the replacement API for the existing Next.js UI. It keeps the existing PostgreSQL schema and `/api` URL contract; no UI redesign or destructive database migration is part of this release.

## Verified locally

- `api-worker`: TypeScript check passes and 11 Vitest tests pass.
- `frontend`: the production build passes and generates 68 routes.
- Admin routes are mounted at `/api/admin` and are protected by the Worker’s admin middleware.
- Public media is served through the Worker only; certificate objects remain behind authenticated certificate routes.

## Required before production cutover

1. Configure Worker secrets: `AUTH_SECRET`, `RESEND_API_KEY`, and either the `HYPERDRIVE` binding or `DATABASE_URL` for local development. Never place secrets in `wrangler.jsonc` or frontend environment variables.
2. Configure production variables: `FRONTEND_URL`, `ALLOWED_ORIGINS`, `BACKEND_URL`, and `SITE_URL` with the final HTTPS domains. Include both the apex and `www` origin only if both are deployed.
3. Configure optional feature bindings before enabling their UI flows: `R2_BUCKET`/`MEDIA_URL` for uploads, and `SANDBOX_RUNNER_URL`/`SANDBOX_RUNNER_TOKEN` for executable code exercises.
4. Deploy to staging first. Run health and readiness checks, then exercise login, refresh, logout, course enrolment, lesson completion, answer submission, password reset, uploads, certificate download, notifications, and an administrator workflow.
5. Run the Django-vs-Worker contract checks for every UI route used in production. Compare response shape, status code, pagination, permissions, and error responses.
6. Resolve the frontend lint errors before using lint as a blocking CI gate. The existing production build is green, but a clean lint gate is required for release confidence.
7. Keep Django serving production traffic until the staging checklist is signed off. Change `NEXT_PUBLIC_API_URL` only after that approval, deploy the frontend, and monitor Worker logs, latency, error rate, and database connections.

## Rollback

Set `NEXT_PUBLIC_API_URL` back to the Django API and redeploy the frontend. Do not delete records produced during the Worker release; both backends use the same PostgreSQL schema. The detailed procedure is in `backend-migration-rollback.md`.

## Release status

**Not approved for production cutover yet.** The code is locally buildable and the Worker is wired for the existing UI, but the required secrets/bindings, staging verification, full contract comparison, and frontend lint cleanup are still release gates.
