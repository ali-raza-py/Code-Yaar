import { Hono } from "hono";
import type { AppEnv } from "./types";
import { cors } from "./middleware/cors";
import { attachUser } from "./middleware/auth";
import authRoutes from "./modules/auth/routes";
import userRoutes from "./modules/users/routes";
import courseRoutes from "./modules/courses/routes";

const app = new Hono<AppEnv>();

app.use("*", cors);
app.use("/api/*", attachUser);

/** Liveness probe. Mirrors the Django /api/health/ used by the dev launcher. */
app.get("/api/health/", (c) =>
  c.json({ status: "ok", environment: c.env.ENVIRONMENT ?? "unknown" }),
);

/** Readiness probe: verifies database connectivity. */
app.get("/api/health/ready/", async (c) => {
  try {
    const { getSql } = await import("./database/client");
    await getSql(c.env)`SELECT 1 AS ok`;
    return c.json({ status: "ready" });
  } catch (error) {
    return c.json(
      { status: "degraded", detail: "database unreachable" },
      503,
    );
  }
});

app.route("/api/auth", authRoutes);
app.route("/api", userRoutes);
app.route("/api", courseRoutes);

app.notFound((c) => c.json({ detail: "Not found." }, 404));

app.onError((error, c) => {
  // Never leak stack traces or secrets to clients.
  console.error(`[api] ${c.req.method} ${c.req.path}:`, error.message);
  return c.json({ detail: "A server error occurred." }, 500);
});

export default app;
