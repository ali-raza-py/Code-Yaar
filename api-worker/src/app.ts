import { Hono } from "hono";
import type { AppEnv } from "./types";
import { cors } from "./middleware/cors";
import { attachUser } from "./middleware/auth";
import authRoutes from "./modules/auth/routes";
import userRoutes from "./modules/users/routes";
import courseRoutes from "./modules/courses/routes";
import certificateRoutes from "./modules/certificates/routes";

const app = new Hono<AppEnv>();

app.use("*", cors);
app.use("/api/*", attachUser);

/** Liveness probe. Mirrors the Django /api/health/ used by the dev launcher. */
app.get("/api/health/", (c) =>
  c.json({ status: "ok", environment: c.env.ENVIRONMENT ?? "unknown" }),
);

/** Readiness probe: verifies database connectivity. */
app.get("/api/health/ready/", async (c) => {
  console.log("[api] readiness probe start");
  try {
    const { getSql } = await import("./database/client");
    const sql = getSql(c.env);
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("db query timed out after 8s")), 8000),
    );
    await Promise.race([sql`SELECT 1 AS ok`, timeout]);
    console.log("[api] readiness probe ok");
    return c.json({ status: "ready" });
  } catch (error) {
    console.error("[api] readiness check failed:", error);
    return c.json(
      { status: "degraded", detail: "database unreachable" },
      503,
    );
  }
});

app.route("/api/auth", authRoutes);
app.route("/api", userRoutes);
app.route("/api", courseRoutes);
app.route("/api", certificateRoutes);

app.notFound((c) => c.json({ detail: "Not found." }, 404));

app.onError((error, c) => {
  // Never leak stack traces or secrets to clients.
  console.error(`[api] ${c.req.method} ${c.req.path}:`, error.message);
  return c.json({ detail: "A server error occurred." }, 500);
});

export default app;
