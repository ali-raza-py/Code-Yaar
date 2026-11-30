# Frontend API Compatibility — Code Yaar

## Status
No frontend code changes were required for the scaffold. The existing frontend still targets the Django backend.

## Contract the new backend follows
- Base path `/api/`, same resource paths as Django (`/api/courses/`, `/api/tracks/`, `/api/auth/...`).
- DRF pagination envelope: `{ count, next, previous, results }`.
- Auth: `POST /api/auth/login/` returns `{ access, user }`; bearer token on subsequent requests; HttpOnly refresh cookie.
- Errors: `{ detail: "..." }` shape.

## Changes needed at cutover
- Only `NEXT_PUBLIC_API_URL` in the frontend environment, after staging verification and approval.

## Open items
- Refresh-token endpoint and cookie rotation are not yet implemented in the Worker.
- Module endpoints beyond auth/health are not yet implemented.
