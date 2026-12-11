# Backend Migration Plan — Django → Hono/Workers

## Guiding rules
- Keep the existing PostgreSQL database and schema unchanged.
- Old Django backend stays production until explicit approval.
- Migrate module by module; never placeholder responses.
- Differential-test each module against Django before advancing.

## Stages
1. **Phase 1 (done)** — reverse engineering: feature inventory, DB schema reference, API compatibility reference.
2. **Phase 2 (done)** — architecture + Worker scaffold (`api-worker/`), Hyperdrive wiring, DRF-compatible pagination, CORS.
3. **Phase 3 (implemented; staging verification pending)** — auth: Django PBKDF2 verification, JWT access tokens, refresh cookie, email verification, password reset.
4. **Phase 4 (implemented in the Worker; parity verification pending)** — modules in dependency order:
   1. users/profiles
   2. courses/tracks/chapters/lessons
   3. exercises/hints/resources
   4. submissions (sandbox orchestration only)
   5. progress/xp/streak
   6. badges/certificates
   7. leaderboard
   8. notifications
   9. announcements/platform-updates
   10. projects/portfolio
   11. challenges
   12. competitions
   13. practicals
   14. admin APIs
   15. email workflows (Resend)
5. **Phase 5** — email parity via Resend (noreply@codeyaar.tech).
6. **Phase 6** — performance: query budgets, caching, background work via Queues only where justified.
7. **Phase 7** — frontend compatibility check against staging URL.
8. **Phase 8** — differential tests (Vitest + HTTP comparisons).
9. **Phase 9** — production Cloudflare config and secrets.
10. **Phase 10** — staging deploy → frontend integration → readiness review → **STOP for approval** → cutover → rollback available.
11. **Phase 11** — docs (this set).
12. **Phase 12** — definition-of-done checklist.

## Current progress
- The Hono Worker now mounts auth, users, courses, progress, gamification, sandbox orchestration, practicals, projects, notifications, portfolio, community, certificates, and admin routes.
- It retains PostgreSQL and the public `/api` contract so the Next.js UI can move without a UI rewrite.
- The Worker unit suite and TypeScript check pass locally. The Next.js production build also passes.
- Feature parity is **not yet certified**: the Django route inventory contains 432 routes, and every high-risk authenticated/admin flow still needs a staging comparison against Django before cutover.
- The frontend lint command currently has unrelated existing failures; see `backend-release-readiness.md` for the release gate.

## Blockers
- Hyperdrive id must be created in the Cloudflare account (`wrangler hyperdrive create`).
- `AUTH_SECRET`, `DATABASE_URL`, `RESEND_API_KEY` must be set as Worker secrets.
- Staging deploy needs a workers.dev subdomain (already available: codeyaar-education).
