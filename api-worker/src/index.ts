import app from "./app";
import type { Env } from "./types";
import { runScheduledJob } from "./modules/cron/jobs";

/**
 * Cloudflare Workers entrypoint.
 * - `fetch` routes HTTP traffic through the Hono app.
 * - `scheduled` runs cron jobs (course publishing, digests, reminders).
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledJob(event.cron, env));
  },
};
