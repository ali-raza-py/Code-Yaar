import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql, type Sql } from "../../database/client";
import { requireAuth } from "../../middleware/auth";
import { getR2Object, putR2Object } from "../../storage/r2";
import {
  qrSvgDataUrl,
  renderCertificatePdf,
  renderCertificateSvg,
} from "./pdf";

type Row = Record<string, any>;

const certificates = new Hono<AppEnv>();

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function verificationUrl(env: AppEnv["Bindings"], publicId: string): string {
  const base = (env.SITE_URL ?? env.FRONTEND_URL ?? "https://codeyaar.tech").replace(/\/+$/, "");
  return `${base}/verify/${encodeURIComponent(publicId)}`;
}

async function resolveCertificate(sql: Sql, identifier: string): Promise<Row | null> {
  if (!identifier) return null;
  const rows = await sql`
    SELECT c.*, co.slug AS course_slug
    FROM certificates_certificate c
    LEFT JOIN learning_course co ON co.id = c.course_id
    WHERE c.public_id = ${identifier} OR lower(c.credential_id) = lower(${identifier})
    LIMIT 1
  `;
  return rows[0] ?? null;
}

async function checkCourseEligibility(
  sql: Sql,
  userId: number,
  course: Row,
) {
  const courseId = num(course.id);
  const requirements: Array<{
    key: string;
    label: string;
    met: boolean;
    detail: string;
  }> = [];

  if (!course.certification_enabled) {
    requirements.push({
      key: "certification",
      label: "Certification",
      met: false,
      detail: "This course does not offer a certificate.",
    });
    return {
      eligible: false,
      final_score: null as number | null,
      requirements,
      lessons_required: Boolean(course.require_all_lessons),
      lessons_completed: 0,
      lessons_total: 0,
      assessment_required: Boolean(course.require_final_assessment),
      assessment_items: 0,
      assessment_passed: 0,
    };
  }

  const [enrollmentRows, lessonStatsRows, assessmentRows] = await Promise.all([
    sql`
      SELECT id FROM learning_enrollment
      WHERE user_id = ${userId} AND course_id = ${courseId}
      LIMIT 1
    `,
    sql`
      SELECT
        COUNT(DISTINCT l.id)::int AS total,
        COUNT(DISTINCT lp.lesson_id) FILTER (
          WHERE lp.user_id = ${userId} AND lp.status IN ('completed', 'mastered')
        )::int AS completed
      FROM learning_lesson l
      JOIN learning_chapter ch ON ch.id = l.chapter_id
      LEFT JOIN learning_lessonprogress lp ON lp.lesson_id = l.id AND lp.user_id = ${userId}
      WHERE ch.course_id = ${courseId} AND ch.is_active = true AND l.is_active = true
    `,
    sql`
      SELECT
        COUNT(DISTINCT ex.id)::int AS total,
        COUNT(DISTINCT ea.exercise_id) FILTER (
          WHERE ea.user_id = ${userId} AND ea.status = 'correct'
        )::int AS passed
      FROM learning_exercise ex
      JOIN learning_lesson l ON l.id = ex.lesson_id
      JOIN learning_chapter ch ON ch.id = l.chapter_id
      LEFT JOIN learning_exerciseattempt ea ON ea.exercise_id = ex.id AND ea.user_id = ${userId}
      WHERE ch.course_id = ${courseId}
        AND ch.is_active = true AND l.is_active = true
        AND ex.is_final_assessment = true AND ex.is_active = true
    `,
  ]);

  const enrolled = enrollmentRows.length > 0;
  requirements.push({
    key: "enrolled",
    label: "Enrolled in course",
    met: enrolled,
    detail: enrolled ? "You are enrolled." : "Enroll before you can be certified.",
  });

  const lessonsCompleted = num(lessonStatsRows[0]?.completed);
  const lessonsTotal = num(lessonStatsRows[0]?.total);
  const requireAllLessons = Boolean(course.require_all_lessons);
  const lessonsMet = !requireAllLessons || (lessonsTotal > 0 && lessonsCompleted >= lessonsTotal);
  requirements.push({
    key: "lessons",
    label: "Complete all lessons",
    met: lessonsMet,
    detail: `${lessonsCompleted} of ${lessonsTotal} lessons completed.`,
  });

  const assessmentItems = num(assessmentRows[0]?.total);
  const assessmentPassed = num(assessmentRows[0]?.passed);
  const finalScore =
    assessmentItems > 0
      ? Math.round((assessmentPassed / assessmentItems) * 1000) / 10
      : null;
  const requireFinalAssessment = Boolean(course.require_final_assessment);
  const threshold = num(course.certification_passing_score ?? 70);

  if (requireFinalAssessment) {
    const assessmentMet = assessmentItems > 0 && (finalScore ?? 0) >= threshold;
    const detail =
      assessmentItems === 0
        ? "This course has no final assessment configured yet."
        : `Final assessment ${finalScore ?? 0}% (need ${threshold}%).`;
    requirements.push({
      key: "assessment",
      label: `Pass final assessment (${threshold}%)`,
      met: assessmentMet,
      detail,
    });
  }

  return {
    eligible: enrolled && requirements.every((r) => r.met),
    final_score: finalScore,
    requirements,
    lessons_required: requireAllLessons,
    lessons_completed: lessonsCompleted,
    lessons_total: lessonsTotal,
    assessment_required: requireFinalAssessment,
    assessment_items: assessmentItems,
    assessment_passed: assessmentPassed,
  };
}

async function serializeSummary(
  c: { env: AppEnv["Bindings"]; req: { url: string } },
  cert: Row,
) {
  const pubId = String(cert.public_id);
  const verifyUrl = verificationUrl(c.env, pubId);
  const origin = new URL(c.req.url).origin;
  return {
    id: num(cert.id),
    public_id: pubId,
    credential_id: cert.credential_id,
    student_name: cert.student_name,
    course_title: cert.course_title,
    course: num(cert.course_id),
    course_slug: cert.course_slug ?? null,
    issued_at: iso(cert.issued_at),
    completion_verified_at: iso(cert.completion_verified_at),
    final_score: cert.final_score != null ? Number(cert.final_score) : null,
    status: cert.status,
    is_valid: cert.status === "active",
    verification_url: verifyUrl,
    pdf_url: `${origin}/api/certificates/${encodeURIComponent(pubId)}/download/?format=pdf`,
    png_url: `${origin}/api/certificates/${encodeURIComponent(pubId)}/download/?format=png`,
    qr_data_url: await qrSvgDataUrl(verifyUrl),
    issuer: "Code Yaar Academy",
  };
}

/** GET /api/me/certificates/ */
certificates.get("/me/certificates/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const rows = await sql`
    SELECT c.*, co.slug AS course_slug
    FROM certificates_certificate c
    LEFT JOIN learning_course co ON co.id = c.course_id
    WHERE c.user_id = ${userId}
    ORDER BY c.issued_at DESC
  `;
  const list = await Promise.all(rows.map((r) => serializeSummary(c, r)));
  return c.json(list);
});

/** GET /api/courses/:slug/certificate/eligibility/ */
certificates.get("/courses/:slug/certificate/eligibility/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";
  const courseRows = await sql`
    SELECT * FROM learning_course WHERE slug = ${slug} AND is_active = true LIMIT 1
  `;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Course not found." }, 404);

  const result = await checkCourseEligibility(sql, userId, course);
  return c.json(result);
});

/** POST /api/courses/:slug/certificate/issue/ */
certificates.post("/courses/:slug/certificate/issue/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const slug = c.req.param("slug") ?? "";

  const courseRows = await sql`
    SELECT * FROM learning_course
    WHERE slug = ${slug} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Course not found." }, 404);
  const courseId = num(course.id);

  const eligibility = await checkCourseEligibility(sql, userId, course);
  if (!eligibility.eligible) {
    return c.json(
      {
        detail: "Certificate requirements are not yet met.",
        eligibility,
      },
      412,
    );
  }

  const cert = await sql.begin(async (tx) => {
    const q = tx as unknown as typeof sql;
    await q`
      SELECT id FROM learning_enrollment
      WHERE user_id = ${userId} AND course_id = ${courseId}
      FOR UPDATE
    `;

    const existing = await q`
      SELECT c.*, ${slug}::text AS course_slug
      FROM certificates_certificate c
      WHERE c.user_id = ${userId} AND c.course_id = ${courseId}
        AND c.status IN ('active', 'superseded')
      LIMIT 1
    `;
    if (existing[0]) return existing[0];

    const userRows = await q`
      SELECT username, first_name, last_name FROM auth_user WHERE id = ${userId} LIMIT 1
    `;
    const u = userRows[0];
    const studentName =
      `${u?.first_name ?? ""} ${u?.last_name ?? ""}`.trim() ||
      String(u?.username ?? "Student");

    const publicId = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const credentialId = `CY-${new Date().getUTCFullYear()}-${publicId.slice(0, 8).toUpperCase()}`;

    const inserted = await q`
      INSERT INTO certificates_certificate
        (user_id, course_id, public_id, credential_id, student_name, course_title,
         final_score, status, issued_at, completion_verified_at)
      VALUES
        (${userId}, ${courseId}, ${publicId}, ${credentialId}, ${studentName}, ${String(course.title)},
         ${eligibility.final_score}, 'active', now(), now())
      RETURNING *
    `;
    const row = inserted[0]!;

    await q`
      INSERT INTO certificates_certificateevent
        (certificate_id, action, performed_by_id, reason, snapshot, created_at)
      VALUES
        (${num(row.id)}, 'issued', ${userId}, '', ${JSON.stringify({ credential_id: credentialId, final_score: eligibility.final_score })}::jsonb, now())
    `.catch(() => undefined);

    return { ...row, course_slug: slug };
  });

  const payload = await serializeSummary(c, cert);
  return c.json(payload, 201);
});

/** GET /api/certificates/verify/:public_id/ — public, privacy-safe verification. */
certificates.get("/certificates/verify/:public_id/", async (c) => {
  const sql = getSql(c.env);
  const identifier = c.req.param("public_id") ?? "";
  const cert = await resolveCertificate(sql, identifier);
  if (!cert) {
    return c.json(
      {
        valid: false,
        found: false,
        detail: "No certificate matches this identifier.",
      },
      404,
    );
  }

  const isValid = cert.status === "active";
  const verifyUrl = verificationUrl(c.env, String(cert.public_id));
  return c.json({
    valid: isValid,
    found: true,
    kind: "certificate",
    public_id: cert.public_id,
    credential_id: cert.credential_id,
    student_name: cert.student_name,
    course_title: cert.course_title,
    issued_at: iso(cert.issued_at),
    completion_verified_at: iso(cert.completion_verified_at),
    status: cert.status,
    revoked: cert.status === "revoked",
    superseded: cert.status === "superseded",
    issuer: "Code Yaar Academy",
    verification_url: verifyUrl,
    qr_data_url: isValid ? await qrSvgDataUrl(verifyUrl) : "",
    final_score: cert.final_score != null ? Number(cert.final_score) : null,
  });
});

/** GET /api/certificates/verify/:public_id/image.png — public Open Graph preview. */
certificates.get("/certificates/verify/:public_id/image.png", async (c) => {
  const sql = getSql(c.env);
  const cert = await resolveCertificate(sql, c.req.param("public_id") ?? "");
  if (!cert || cert.status !== "active") {
    return c.json({ detail: "Not found." }, 404);
  }
  const pubId = String(cert.public_id);
  if (c.env.R2_BUCKET) {
    const cached = await getR2Object(c.env, `certificates/${pubId}.png`).catch(() => null);
    if (cached) {
      return new Response(cached.body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
  }
  const svg = renderCertificateSvg({
    public_id: pubId,
    credential_id: String(cert.credential_id),
    student_name: String(cert.student_name),
    course_title: String(cert.course_title),
    issued_at: iso(cert.issued_at) ?? "",
    final_score: cert.final_score != null ? Number(cert.final_score) : null,
    verification_url: verificationUrl(c.env, pubId),
  });
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

/** GET /api/certificates/:public_id/download/ — owner/staff PDF or PNG/SVG download. */
certificates.get("/certificates/:public_id/download/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const userId = Number(c.get("userId"));
  const role = c.get("role");
  const cert = await resolveCertificate(sql, c.req.param("public_id") ?? "");
  if (!cert) return c.json({ detail: "Not found." }, 404);

  if (num(cert.user_id) !== userId && role !== "admin" && !c.get("isSuperuser")) {
    return c.json({ detail: "Not allowed." }, 403);
  }

  await sql`
    INSERT INTO certificates_certificateevent
      (certificate_id, action, performed_by_id, reason, snapshot, created_at)
    VALUES
      (${num(cert.id)}, 'downloaded', ${userId}, '', '{}'::jsonb, now())
  `.catch(() => undefined);

  const fmt = (c.req.query("format") ?? "pdf").toLowerCase();
  const pubId = String(cert.public_id);
  const cred = String(cert.credential_id);
  const renderData = {
    public_id: pubId,
    credential_id: cred,
    student_name: String(cert.student_name),
    course_title: String(cert.course_title),
    issued_at: iso(cert.issued_at) ?? "",
    final_score: cert.final_score != null ? Number(cert.final_score) : null,
    verification_url: verificationUrl(c.env, pubId),
  };

  if (fmt === "png") {
    if (c.env.R2_BUCKET) {
      const cached = await getR2Object(c.env, `certificates/${pubId}.png`).catch(() => null);
      if (cached) {
        return new Response(cached.body, {
          headers: {
            "Content-Type": "image/png",
            "Content-Disposition": `attachment; filename="code-yaar-${cred}.png"`,
          },
        });
      }
    }
    const svg = renderCertificateSvg(renderData);
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="code-yaar-${cred}.svg"`,
      },
    });
  }

  if (c.env.R2_BUCKET) {
    const cachedPdf = await getR2Object(c.env, `certificates/${pubId}.pdf`).catch(() => null);
    if (cachedPdf) {
      return new Response(cachedPdf.body, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="code-yaar-${cred}.pdf"`,
        },
      });
    }
  }

  const pdfBytes = await renderCertificatePdf(renderData);
  if (c.env.R2_BUCKET) {
    await putR2Object(c.env, `certificates/${pubId}.pdf`, pdfBytes, "application/pdf").catch(
      () => undefined,
    );
  }
  return new Response(pdfBytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="code-yaar-${cred}.pdf"`,
    },
  });
});

export default certificates;
