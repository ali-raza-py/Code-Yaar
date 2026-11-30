# Backend Migration Test Results

## Current
| Check | Result |
|---|---|
| `npm run typecheck` (api-worker) | pass |
| Wrangler build | pass |
| Unit/integration tests | not yet written |
| Differential tests vs Django | not yet run |

## Planned test coverage
- Auth: existing-user login (PBKDF2), invalid credentials, token expiry, permission escalation, cross-user access.
- Courses/tracks/lessons: list/detail parity with Django responses.
- Progress/XP: idempotent updates.
- Badges/certificates/leaderboard/notifications: parity.
- Admin: authorization enforcement.
- Error paths and pagination.

## Honest note
Feature parity has NOT been claimed. The Worker scaffold implements auth/health only; the remaining modules are pending.
