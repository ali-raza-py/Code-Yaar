# Performance Results — Official Code Yaar

## Baseline (before optimization)

Measured on dev build (Next.js 16.4, Turbopack) on localhost:3000, Lighthouse 13.6, mobile emulation, single run.

| Metric | Value |
|---|---:|
| Lighthouse Performance | 38 |
| LCP | 9.7 s |
| FCP | 1.0 s |
| CLS | 0.003 |
| TBT | 1,730 ms |
| Speed Index | 14.2 s |
| TTFB | 7.36 s |

### Backend query counts (from tests_performance.py)
| Endpoint | Queries |
|---|---:|
| GET /api/courses/ (anon) | 3 |
| GET /api/courses/ (auth) | 4 |
| GET /api/tracks/<slug>/ (anon) | 2 |
| GET /api/tracks/<slug>/ (auth) | 4 |
| GET /api/leaderboard/ | 4 |
| GET /api/practicals/ (anon) | 2 |
| GET /api/practicals/ (auth) | 3 |
| GET /api/profile/stats/ | 16 |
| GET /api/announcements/ | 3 |

### Key bottleneck
TTFB is dominated by the remote backend (code-yaar.ethiodeploy.app) round trip, not by frontend rendering. Frontend FCP is already 1.0s. The Supabase pooler (ap-northeast-2) adds ~2s per DB query at CONN_MAX_AGE=0.

## After optimization
Not yet measured. Requires pointing frontend to local backend and re-running Lighthouse after query fixes.

## Limitations
- Baseline measured against the remote production backend, not local, so TTFB reflects network, not code.
- Single run; no median over multiple runs.
- Desktop scores not captured.
