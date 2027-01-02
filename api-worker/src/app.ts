import { Hono } from "hono";
import type { AppEnv } from "./types";
import { cors } from "./middleware/cors";
import { attachUser } from "./middleware/auth";
import {
  maintenanceGuard,
  fetchMaintenanceSnapshot,
} from "./middleware/maintenance";
import { getR2Object } from "./storage/r2";
import authRoutes from "./modules/auth/routes";
import userRoutes from "./modules/users/routes";
import courseRoutes from "./modules/courses/routes";
import progressRoutes from "./modules/progress/routes";
import gamificationRoutes from "./modules/gamification/routes";
import sandboxRoutes from "./modules/sandbox/routes";
import practicalRoutes from "./modules/practicals/routes";
import projectRoutes from "./modules/projects/routes";
import notificationRoutes from "./modules/notifications/routes";
import portfolioRoutes from "./modules/portfolio/routes";
import communityRoutes from "./modules/community/routes";
import certificateRoutes from "./modules/certificates/routes";
import adminRoutes from "./modules/admin/routes";

const app = new Hono<AppEnv>();

app.use("*", cors);
app.use("/api/*", attachUser);
app.use("/api/*", maintenanceGuard);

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

/** Public platform maintenance status (exempt from maintenance block). */
app.get("/api/platform/status/", async (c) => {
  const snapshot = await fetchMaintenanceSnapshot(c.env);
  c.header("Cache-Control", "public, max-age=15");
  return c.json({
    maintenance_mode: snapshot.is_enabled,
    maintenance_message: snapshot.maintenance_message,
    estimated_return_time: snapshot.estimated_return_time,
  });
});

/** Public R2 media proxy for uploaded assets (certificates stay private behind /api/certificates/). */
app.get("/media/*", async (c) => {
  const key = c.req.path.replace(/^\/media\//, "");
  if (!key || key.startsWith("certificates/") || key.includes("..")) {
    return c.json({ detail: "Not found." }, 404);
  }
  if (!c.env.R2_BUCKET) {
    return c.json({ detail: "Media storage not configured." }, 404);
  }
  const obj = await getR2Object(c.env, key);
  if (!obj) {
    return c.json({ detail: "Not found." }, 404);
  }
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("cache-control", "public, max-age=86400");
  return new Response(obj.body, { headers });
});

app.route("/api/auth", authRoutes);
app.route("/api", userRoutes);
app.route("/api", courseRoutes);
app.route("/api", progressRoutes);
app.route("/api", gamificationRoutes);
app.route("/api", sandboxRoutes);
app.route("/api", practicalRoutes);
app.route("/api", projectRoutes);
app.route("/api", notificationRoutes);
app.route("/api", portfolioRoutes);
app.route("/api", communityRoutes);
app.route("/api", certificateRoutes);
app.route("/api/admin", adminRoutes);

app.notFound((c) => c.json({ detail: "Not found." }, 404));

app.onError((error, c) => {
  // Never leak stack traces or secrets to clients.
  console.error(`[api] ${c.req.method} ${c.req.path}:`, error.message);
  return c.json({ detail: "A server error occurred." }, 500);
});

export default app;
