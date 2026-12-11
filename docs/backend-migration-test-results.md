# Backend Migration Test Results

## Current local verification
| Check | Result |
|---|---|
| `npm run typecheck` (api-worker) | pass |
| `npm test` (api-worker) | pass — 11 tests |
| `npm run build` (frontend) | pass — 68 routes |
| `npm run lint` (frontend) | fail — 14 existing errors, 60 warnings |
| Wrangler build/deploy against current Cloudflare account | not run in this workspace |
| Differential tests vs Django | not yet run |

## Planned test coverage
- Auth: existing-user login (PBKDF2), invalid credentials, token expiry, permission escalation, cross-user access.
- Courses/tracks/lessons: list/detail parity with Django responses.
- Progress/XP: idempotent updates.
- Badges/certificates/leaderboard/notifications: parity.
- Admin: authorization enforcement.
- Error paths and pagination.

## Honest note
Feature parity has NOT been claimed. The Worker contains substantially more than auth/health, but local tests are route/auth/utility coverage only and do not prove live PostgreSQL, R2, Resend, sandbox, or Django-response parity.
