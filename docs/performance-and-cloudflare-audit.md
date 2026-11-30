# Performance and Cloudflare Audit — Official Code Yaar

## 1. Current architecture
- Frontend: Next.js 16.3 (App Router), TypeScript, Tailwind, shadcn/ui, GSAP, OpenNext Cloudflare adapter.
- Backend: Django 6 + DRF, Python, PostgreSQL (Supabase pooler), JWT (SimpleJWT) with HttpOnly refresh cookie, Resend email.
- Cache: Django LocMem/Redis + server-side ResponseCacheMiddleware for anonymous public GETs.
- Tests: learning.tests_performance guards query counts on hot endpoints.

## 2. Current hosting
- Frontend target: Cloudflare Workers via OpenNext (wrangler.jsonc present, nodejs_compat).
- Backend: external Python host (EthioDeploy historically). Supabase Postgres.
- Domain: codeyaar.tech; sender noreply@codeyaar.tech via Resend.

## 3. Frontend performance weaknesses
- Heavy GSAP/animation libs loaded globally; partially mitigated by IntersectionObserver lazy loading.
- Large team/hero images converted to WebP.
- Cloudflare adapter (OpenNext) in use; image optimization via Cloudflare IMAGES binding.

## 4. Backend performance weaknesses
- Supabase pooler in Japan adds ~2s per request when DB_CONN_MAX_AGE=0 (per-request reconnect). Profile stats endpoint: 16 queries, ~2.5s.
- Course list: 3-4 queries, ~2.7s (DB latency dominated).
- Maintenance middleware adds 1 query per request (cached 15s).

## 5. Database performance weaknesses
- CONN_MAX_AGE=0 enforced for pooler safety; trades connection reuse for pool slots.
- Indexes added via migration 0042.

## 6. Large dependencies
- GSAP, Monaco/code editors, Next.js runtime polyfills (~14 KiB legacy JS).
- Backend: django-silk (dev only), debug_toolbar (dev only).

## 7. Cloudflare runtime compatibility
- Frontend: OpenNext adapter verified (nodejs_compat). Build produces .open-next/worker.js.
- Backend: Django cannot run on Cloudflare Python Workers reliably (WSGI/ASGI, DB drivers, long-running ops). Decision: Option B (hybrid) — frontend on Cloudflare, Django stays external.

## 8. Deployment blockers
- BACKEND_URL / NEXT_PUBLIC_API_URL must be public HTTPS for production build.
- Cross-site cookies require SameSite=None + Secure in production.
- DB pooler latency dominates TTFB.

## 9. Security concerns
- Secrets via env only; never committed. CORS/CSRF configured. Throttles on auth endpoints. Admin endpoints gated.

## 10. Recommended architecture
- Frontend: Cloudflare Workers (OpenNext) + Cloudflare CDN/ASSETS.
- Backend: Django on existing Python host, connected over HTTPS.
- Database: Supabase Postgres (unchanged). Redis optional for shared cache.
- Email: Resend (already migrated).
