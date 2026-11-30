# Backend Migration Rollback — Code Yaar

## Cutover is NOT performed
The frontend still points at the Django backend (`https://code-yaar.ethiodeploy.app/api/`). No production API URL change has been made.

## If cutover has happened and problems occur
1. Restore the frontend `NEXT_PUBLIC_API_URL` to the Django backend and redeploy the frontend Worker.
2. Confirm Django is still running and reachable.
3. Preserve all rows written by the new backend — never delete production records during rollback.
4. Investigate compatibility mismatches before retrying.

## Data safety
- New backend uses the same PostgreSQL schema; no destructive migrations were run.
- Auth compatibility: passwords are verified in their existing Django format, so no account is invalidated by a rollback.

## Verification after rollback
- Homepage, login, course catalog load.
- Resend email still sends from `noreply@codeyaar.tech`.
