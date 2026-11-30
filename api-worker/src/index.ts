import app from "./app";
import type { Env } from "./types";

/**
 * Cloudflare Workers entrypoint. The Hono app handles routing; this file keeps
 * the export shape Wrangler expects for a workers.dev deployment.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },
};
