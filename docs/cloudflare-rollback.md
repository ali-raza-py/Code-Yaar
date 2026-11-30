# Cloudflare Rollback Procedure — Official Code Yaar

## Rollback to previous deployment
1. The previous deployment remains available on the Cloudflare Workers dashboard under "Deployments".
2. Click "Rollback" on the last known-good deployment; traffic reverts immediately.
3. No DNS change needed if using the same worker name.

## Rollback to external hosting
1. Re-point DNS for codeyaar.tech to the previous host (EthioDeploy/Vercel).
2. Restore the previous frontend build artifact.
3. Backend (Django) is unchanged and continues serving /api.

## Database
- No database migrations were performed as part of this work. No rollback needed.
- Never drop tables/columns; all changes were additive.

## Verification after rollback
- Confirm homepage loads, login works, course catalog loads.
- Confirm Resend email still sends (key in backend env, unchanged).
