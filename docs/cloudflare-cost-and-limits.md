# Cloudflare Cost and Limits — Official Code Yaar

## Free services used
- Cloudflare Workers (frontend hosting) — free tier: 100k requests/day, 10ms CPU/request (free), 128MB memory.
- Cloudflare ASSETS (static asset delivery) — included with Workers.
- Cloudflare IMAGES binding — free tier limited; image transforms billed beyond free allowance.
- Cloudflare CDN / caching — included.

## Potential paid services
- Workers Paid ($5/mo) if CPU time or request volume exceeds free limits.
- Cloudflare Images (transformations) beyond free tier.
- R2 storage if large media offloaded (not currently used).
- D1 database (not used — PostgreSQL/Supabase remains source of truth).

## Expected resource usage
- Frontend traffic: moderate (educational platform). Free tier likely sufficient initially.
- Backend: external (not on Cloudflare) — no Workers cost for API.

## Runtime limitations
- Workers CPU limit 10ms (free) / 30s (paid) per request — frontend SSR must stay light.
- No filesystem writes; media served from backend/Supabase.
- nodejs_compat flag required for Next.js.

## Upgrade triggers
- >100k requests/day → Workers Paid.
- CPU time exceeded on SSR routes → optimize or upgrade.
- Image transform quota exceeded → cache aggressively or upgrade.

## Cost risks
- Accidental high-traffic bot scraping could exhaust free request quota.
- Image optimization transforms billed per unique transformation.
