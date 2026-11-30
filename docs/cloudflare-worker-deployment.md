# Cloudflare Worker Deployment — Code Yaar API

## Prerequisites
- Cloudflare account (workers.dev subdomain: `codeyaar-education`).
- Existing PostgreSQL (Supabase) connection string.
- `AUTH_SECRET` (long random string).
- `RESEND_API_KEY`.

## Commands (verified scripts in `api-worker/package.json`)
```bash
cd api-worker
npm install
npm run typecheck     # tsc --noEmit
npm test              # vitest run
npm run dev           # wrangler dev (local Worker)
npm run deploy        # wrangler deploy
npm run deploy:staging# wrangler deploy --env staging
```

## Secrets (never committed)
```bash
wrangler secret put DATABASE_URL
wrangler secret put AUTH_SECRET
wrangler secret put RESEND_API_KEY
# or, for Hyperdrive:
wrangler hyperdrive create codeyaar-db --connection-string="<DATABASE_URL>"
# then put the returned id into wrangler.jsonc hyperdrive[0].id
```

## Environment separation
- Local: `.dev.vars` (copy `.dev.vars.example`).
- Staging: `wrangler deploy --env staging`.
- Production: `wrangler deploy --env production`.

## Free plan limits (verify before relying on them)
- Workers: 100k requests/day, 10ms CPU/request (free).
- Hyperdrive: available on free plan with connection limits.
- Queues: limited on free plan.
- Observability: logs available; retention limited.

## Health checks
- `GET /api/health/` → `{status:"ok"}`.
- `GET /api/health/ready/` → `{status:"ready"}` when the DB is reachable.
