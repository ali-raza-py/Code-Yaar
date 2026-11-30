# Backend Performance Results — Hono Worker

## Status
Scaffold typechecks and builds; no production traffic measured yet.

## Design expectations (not measured)
- Worker cold start: <50ms typical for a small Hono bundle.
- Simple cached public GETs: target <100ms excluding DB network latency.
- DB-backed reads: bounded by the Supabase region round trip (same as Django).

## Measured
- `tsc --noEmit`: passes.
- Worker bundle builds with Wrangler (see deployment doc).

## Not measured
- Real request latency, CPU time, and DB query plans under load. These need staging traffic and Cloudflare analytics.
