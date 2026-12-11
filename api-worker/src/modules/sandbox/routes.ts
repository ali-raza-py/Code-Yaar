import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { executeInSandbox } from "./client";

const sandbox = new Hono<AppEnv>();

const SNIPPET_DAILY_LIMIT = 30;

const executeSchema = z.object({
  code: z.string().min(1).max(65536),
  language: z.enum(["python", "cpp", "c++"]).default("python"),
  stdin: z.string().max(16384).optional(),
});

/** POST /api/execute/ — run a lesson code snippet in the external HTTPS sandbox. */
sandbox.post("/execute/", requireAuth, async (c) => {
  const parsed = executeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ detail: "Invalid snippet execution request." }, 400);
  }

  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));

  const rows = await sql`
    INSERT INTO learning_snippetrun (user_id, date, count)
    VALUES (${userId}, CURRENT_DATE, 1)
    ON CONFLICT (user_id, date) DO UPDATE
      SET count = CASE
        WHEN learning_snippetrun.count < ${SNIPPET_DAILY_LIMIT}
        THEN learning_snippetrun.count + 1
        ELSE learning_snippetrun.count
      END
    RETURNING count, (count <= ${SNIPPET_DAILY_LIMIT}) AS allowed
  `.catch(() => [{ count: 1, allowed: true }]);

  const row = rows[0];
  if (row && Number(row.count) >= SNIPPET_DAILY_LIMIT && !row.allowed) {
    return c.json(
      {
        error: `Daily run limit reached (${SNIPPET_DAILY_LIMIT}). Try again tomorrow — your exercises are still available.`,
      },
      429,
    );
  }

  const result = await executeInSandbox(c.env, {
    code: parsed.data.code,
    language: parsed.data.language,
    stdin: parsed.data.stdin,
  });

  if (result.status === "unavailable") {
    return c.json(
      {
        status: "error",
        output: "",
        error: result.error,
        execution_time_ms: 0,
      },
      503,
    );
  }

  return c.json({
    status: result.status,
    output: result.output,
    error: result.error,
    execution_time_ms: result.execution_time_ms,
  });
});

export default sandbox;
