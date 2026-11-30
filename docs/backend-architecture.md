# Backend Architecture — TypeScript / Hono on Cloudflare Workers

## Stack
| Layer | Technology |
|---|---|
| Runtime | Cloudflare Workers (nodejs_compat) |
| Framework | Hono |
| Language | TypeScript |
| Database | Existing PostgreSQL (Supabase) |
| DB access | postgres.js over Cloudflare Hyperdrive (DATABASE_URL fallback) |
| Validation | Zod |
| Auth | JWT access (jose) + HttpOnly refresh cookie, Django PBKDF2 password verification |
| Tests | Vitest |
| Deploy | Wrangler |

## Layout (`api-worker/`)
```
src/
  index.ts            # Workers entrypoint
  app.ts              # Hono app + middleware wiring
  types.ts            # Env / AppEnv types
  config/env.ts       # DB URL, CORS origins, environment helpers
  database/client.ts  # postgres.js singleton (Hyperdrive aware)
  middleware/         # cors, auth (attachUser, requireAuth, requireAdmin)
  modules/
    auth/             # password.ts (Django-compatible), jwt.ts, routes.ts
  utils/pagination.ts # DRF-compatible pagination envelope
```

## Design decisions
- **Keep PostgreSQL.** No D1. Existing schema is the contract.
- **Hyperdrive** pools connections near the database; `prepare:false` matches the transaction pooler.
- **Passwords stay valid.** `password.ts` verifies Django `pbkdf2_sha256` hashes in WebCrypto, so no user is forced to reset.
- **API contract preserved.** Paths, DRF pagination (`count`/`next`/`previous`/`results`), and status codes mirror Django.
- **No code execution in Workers.** Exercise evaluation stays on the existing sandbox service; the Worker only orchestrates.
- **Security.** CORS echoes only configured origins; admin checks are server-side; errors never leak internals.

## Module status
- Auth: implemented (login, me, health).
- Courses/tracks/lessons/exercises/progress/badges/certificates/leaderboard/notifications/admin: scaffolded for migration (see `backend-migration-plan.md`).
