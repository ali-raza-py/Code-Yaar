import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { requireAuth, requireAdmin } from "../../middleware/auth";
import { applicationBaseUrl } from "../../config/env";
import QRCode from "qrcode";

const certificates = new Hono<AppEnv>();

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function randomPublicId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(20)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomCredentialId(): string {
  return `CY-${new Date().getUTCFullYear()}-${Array.from(crypto.getRandomValues(new Uint8Array(3)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

certificates.get("/me/certificates/", requireAuth, async (c) => {
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const rows = await sql`
    SELECT cert.*, c.slug AS course_slug, t.slug AS track_slug, t.title AS track_title
    FROM certificates_certificate cert
    LEFT JOIN learning_course c ON c.id = cert.course_id
    LEFT JOIN learning_careertrack t ON t.id = cert.track_id
    WHERE cert.user_id = ${uid}
    ORDER BY cert.issued_at DESC
  `;
  const results = await Promise.all(rows.map(async (row) => {
    const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(String(row.credential_id))}`;
    const base = (c.env.BACKEND_URL ?? applicationBaseUrl(c.env)).replace(/\/+$/, "");
    const publicId = String(row.public_id);
    return {
    id: num(row.id),
    public_id: publicId,
    credential_id: String(row.credential_id),
    student_name: String(row.student_name),
    course_title: String(row.course_title),
    course: row.course_id == null ? null : num(row.course_id),
    course_slug: row.course_slug ?? null,
    track: row.track_id == null ? null : num(row.track_id),
    track_slug: row.track_slug ?? null,
    track_title: row.track_title ?? null,
    issued_at: String(row.issued_at),
    completion_verified_at: row.completion_verified_at ? String(row.completion_verified_at) : null,
    final_score: row.final_score == null ? null : Number(row.final_score),
    status: String(row.status),
    is_valid: row.status === "active",
    verification_url: verificationUrl,
    pdf_url: `${base}/api/certificates/${encodeURIComponent(publicId)}/download/?format=pdf`,
    png_url: `${base}/api/certificates/${encodeURIComponent(publicId)}/download/?format=png`,
    qr_data_url: await QRCode.toDataURL(verificationUrl, { width: 240, margin: 1 }),
    issuer: "Code Yaar Academy",
    };
  }));
  return c.json(results);
});

certificates.get("/courses/:slug/certificate/eligibility/", requireAuth, async (c) => {
  const slug = c.req.param("slug") ?? "";
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const courseRows = await sql`
    SELECT id, title, certification_enabled, require_all_lessons,
           require_final_assessment, certification_passing_score
    FROM learning_course
    WHERE slug = ${slug} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Course not found." }, 404);
  const enrollment = await sql`
    SELECT id FROM learning_enrollment
    WHERE user_id = ${uid} AND course_id = ${num(course.id)}
    LIMIT 1
  `;
  const lessonStats = await sql`
    SELECT count(*)::int AS total,
      (SELECT count(*)::int
       FROM learning_lessonprogress lp
       JOIN learning_lesson l2 ON l2.id = lp.lesson_id
       JOIN learning_chapter ch2 ON ch2.id = l2.chapter_id
       WHERE lp.user_id = ${uid}
         AND ch2.course_id = ${num(course.id)}
         AND lp.status IN ('completed', 'mastered')
         AND l2.is_active = true AND ch2.is_active = true) AS completed
    FROM learning_lesson l
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    WHERE ch.course_id = ${num(course.id)}
      AND l.is_active = true AND ch.is_active = true
  `;
  const assessmentStats = await sql`
    SELECT count(*)::int AS total,
      (SELECT count(*)::int FROM (
        SELECT e.id
        FROM learning_exercise e
        JOIN learning_lesson l ON l.id = e.lesson_id
        JOIN learning_chapter ch ON ch.id = l.chapter_id
        JOIN learning_exerciseattempt ea ON ea.exercise_id = e.id
        WHERE ch.course_id = ${num(course.id)}
          AND e.is_final_assessment = true AND e.is_active = true
          AND l.is_active = true AND ch.is_active = true
          AND ea.user_id = ${uid} AND ea.status = 'correct'
        GROUP BY e.id
      ) passed) AS passed
    FROM learning_exercise e
    JOIN learning_lesson l ON l.id = e.lesson_id
    JOIN learning_chapter ch ON ch.id = l.chapter_id
    WHERE ch.course_id = ${num(course.id)}
      AND e.is_final_assessment = true AND e.is_active = true
      AND l.is_active = true AND ch.is_active = true
  `;
  const lessonsTotal = num(lessonStats[0]?.total);
  const lessonsCompleted = num(lessonStats[0]?.completed);
  const assessmentItems = num(assessmentStats[0]?.total);
  const assessmentPassed = num(assessmentStats[0]?.passed);
  const score = assessmentItems ? (assessmentPassed / assessmentItems) * 100 : null;
  const requireLessons = Boolean(course.require_all_lessons);
  const requireAssessment = Boolean(course.require_final_assessment);
  const lessonsMet = !requireLessons || (lessonsTotal > 0 && lessonsCompleted >= lessonsTotal);
  const assessmentMet = !requireAssessment || (
    assessmentItems > 0 &&
    (score ?? 0) >= num(course.certification_passing_score)
  );
  const eligible = Boolean(course.certification_enabled) && Boolean(enrollment[0]) &&
    lessonsMet && assessmentMet;
  return c.json({
    eligible,
    final_score: score,
    requirements: [
      { key: "certification", label: "Certification", met: Boolean(course.certification_enabled), detail: course.certification_enabled ? "This course offers a certificate." : "This course does not offer a certificate." },
      { key: "enrolled", label: "Enrolled in course", met: Boolean(enrollment[0]), detail: enrollment[0] ? "You are enrolled." : "Enroll before certification." },
      { key: "lessons", label: "Complete all lessons", met: lessonsMet, detail: `${lessonsCompleted} of ${lessonsTotal} lessons completed.` },
      { key: "assessment", label: "Pass final assessment", met: assessmentMet, detail: score == null ? "No final assessment configured." : `${Math.round(score)}% completed.` },
    ],
    lessons_required: requireLessons,
    lessons_completed: lessonsCompleted,
    lessons_total: lessonsTotal,
    assessment_required: requireAssessment,
    assessment_items: assessmentItems,
    assessment_passed: assessmentPassed,
  });
});

certificates.post("/courses/:slug/certificate/issue/", requireAuth, async (c) => {
  const slug = c.req.param("slug") ?? "";
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const eligibilityResponse = await certificates.fetch(
    new Request(`http://worker/courses/${encodeURIComponent(slug)}/certificate/eligibility/`, {
      headers: c.req.raw.headers,
    }),
    c.env,
  );
  if (!eligibilityResponse.ok) return eligibilityResponse;
  const eligibility = await eligibilityResponse.json() as { eligible: boolean };
  if (!eligibility.eligible) {
    return c.json({ detail: "Certificate requirements are not yet met." }, 412);
  }
  const courseRows = await sql`
    SELECT id, title FROM learning_course
    WHERE slug = ${slug} AND is_active = true AND is_published = true LIMIT 1
  `;
  const course = courseRows[0];
  if (!course) return c.json({ detail: "Course not found." }, 404);
  const existing = await sql`
    SELECT cert.*, c.slug AS course_slug
    FROM certificates_certificate cert
    LEFT JOIN learning_course c ON c.id = cert.course_id
    WHERE cert.user_id = ${uid} AND cert.course_id = ${num(course.id)} AND cert.status = 'active'
    LIMIT 1
  `;
  if (existing[0]) {
    const publicId = String(existing[0].public_id);
    const credentialId = String(existing[0].credential_id);
    const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(credentialId)}`;
    const apiBase = (c.env.BACKEND_URL ?? applicationBaseUrl(c.env)).replace(/\/+$/, "");
    return c.json({
      id: num(existing[0].id),
      public_id: publicId,
      credential_id: credentialId,
      status: "active",
      verification_url: verificationUrl,
      pdf_url: `${apiBase}/api/certificates/${encodeURIComponent(publicId)}/download/?format=pdf`,
      png_url: `${apiBase}/api/certificates/${encodeURIComponent(publicId)}/download/?format=png`,
      qr_data_url: await QRCode.toDataURL(verificationUrl, { width: 240, margin: 1 }),
      issuer: "Code Yaar Academy",
    });
  }
  const enrollment = await sql`
    SELECT id FROM learning_enrollment WHERE user_id = ${uid} AND course_id = ${num(course.id)} LIMIT 1
  `;
  const user = await sql`
    SELECT u.username, u.first_name, u.last_name
    FROM auth_user u WHERE u.id = ${uid} LIMIT 1
  `;
  const name = [user[0]?.first_name, user[0]?.last_name].filter(Boolean).join(" ").trim()
    || String(user[0]?.username ?? "Learner");
  const publicId = randomPublicId();
  const credentialId = randomCredentialId();
  const inserted = await sql`
    INSERT INTO certificates_certificate (
      public_id, credential_id, user_id, course_id, track_id, enrollment_id,
      student_name, course_title, issued_at, completion_verified_at,
      final_score, policy_version, status, supersedes_id, issued_by_id,
      issued_automatically, pdf_file, created_at, updated_at
    ) VALUES (
      ${publicId}, ${credentialId}, ${uid}, ${num(course.id)}, null,
      ${enrollment[0] ? num(enrollment[0].id) : null}, ${name}, ${String(course.title)},
      now(), now(), null, 1, 'active', null, null, true, '', now(), now()
    )
    ON CONFLICT (public_id) DO NOTHING
    RETURNING id, public_id, credential_id, status
  `;
  if (!inserted[0]) return c.json({ detail: "Certificate could not be issued." }, 409);
  const issuedPublicId = String(inserted[0].public_id);
  const issuedCredentialId = String(inserted[0].credential_id);
  const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(issuedCredentialId)}`;
  const apiBase = (c.env.BACKEND_URL ?? applicationBaseUrl(c.env)).replace(/\/+$/, "");
  return c.json({
    id: num(inserted[0].id),
    public_id: issuedPublicId,
    credential_id: issuedCredentialId,
    status: "active",
    verification_url: verificationUrl,
    pdf_url: `${apiBase}/api/certificates/${encodeURIComponent(issuedPublicId)}/download/?format=pdf`,
    png_url: `${apiBase}/api/certificates/${encodeURIComponent(issuedPublicId)}/download/?format=png`,
    qr_data_url: await QRCode.toDataURL(verificationUrl, { width: 240, margin: 1 }),
    issuer: "Code Yaar Academy",
  }, 201);
});

certificates.get("/tracks/:slug/certificate/eligibility/", requireAuth, async (c) => {
  const slug = c.req.param("slug") ?? "";
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const tracks = await sql`
    SELECT id, title
    FROM learning_careertrack
    WHERE slug = ${slug} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const track = tracks[0];
  if (!track) return c.json({ detail: "Track not found." }, 404);
  const stats = await sql`
    SELECT
      (SELECT count(*)::int FROM learning_course c
       WHERE c.track_id = ${num(track.id)} AND c.is_active = true AND c.is_published = true) AS total,
      (SELECT count(*)::int FROM learning_course c
       JOIN learning_enrollment en ON en.course_id = c.id
       WHERE c.track_id = ${num(track.id)}
         AND c.is_active = true AND c.is_published = true
         AND en.user_id = ${uid} AND en.status = 'completed') AS completed
  `;
  const total = num(stats[0]?.total);
  const completed = num(stats[0]?.completed);
  const eligible = total > 0 && completed === total;
  return c.json({
    eligible,
    final_score: null,
    requirements: [
      { key: "track", label: "Published learning track", met: true, detail: "This track is published." },
      { key: "courses", label: "Complete all published courses", met: eligible, detail: `${completed} of ${total} courses completed.` },
    ],
    lessons_required: true,
    lessons_completed: 0,
    lessons_total: 0,
    assessment_required: false,
    assessment_items: 0,
    assessment_passed: 0,
  });
});

certificates.post("/tracks/:slug/certificate/issue/", requireAuth, async (c) => {
  const slug = c.req.param("slug") ?? "";
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const tracks = await sql`
    SELECT id, title
    FROM learning_careertrack
    WHERE slug = ${slug} AND is_active = true AND is_published = true
    LIMIT 1
  `;
  const track = tracks[0];
  if (!track) return c.json({ detail: "Track not found." }, 404);
  const stats = await sql`
    SELECT
      (SELECT count(*)::int FROM learning_course c
       WHERE c.track_id = ${num(track.id)} AND c.is_active = true AND c.is_published = true) AS total,
      (SELECT count(*)::int FROM learning_course c
       JOIN learning_enrollment en ON en.course_id = c.id
       WHERE c.track_id = ${num(track.id)}
         AND c.is_active = true AND c.is_published = true
         AND en.user_id = ${uid} AND en.status = 'completed') AS completed
  `;
  const total = num(stats[0]?.total);
  const completed = num(stats[0]?.completed);
  if (total === 0 || completed !== total) {
    return c.json({ detail: "Track certificate requirements are not yet met." }, 412);
  }
  const existing = await sql`
    SELECT id, public_id, credential_id, status
    FROM certificates_certificate
    WHERE user_id = ${uid} AND track_id = ${num(track.id)} AND status = 'active'
    LIMIT 1
  `;
  if (existing[0]) {
    const existingPublicId = String(existing[0].public_id);
    const existingCredentialId = String(existing[0].credential_id);
    const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(existingCredentialId)}`;
    const apiBase = (c.env.BACKEND_URL ?? applicationBaseUrl(c.env)).replace(/\/+$/, "");
    return c.json({
      ...existing[0],
      verification_url: verificationUrl,
      pdf_url: `${apiBase}/api/certificates/${encodeURIComponent(existingPublicId)}/download/?format=pdf`,
      png_url: `${apiBase}/api/certificates/${encodeURIComponent(existingPublicId)}/download/?format=png`,
      qr_data_url: await QRCode.toDataURL(verificationUrl, { width: 240, margin: 1 }),
      issuer: "Code Yaar Academy",
    });
  }
  const user = await sql`
    SELECT username, first_name, last_name FROM auth_user WHERE id = ${uid} LIMIT 1
  `;
  const name = [user[0]?.first_name, user[0]?.last_name].filter(Boolean).join(" ").trim()
    || String(user[0]?.username ?? "Learner");
  const mintedPublicId = randomPublicId();
  const mintedCredentialId = randomCredentialId();
  const inserted = await sql`
    INSERT INTO certificates_certificate (
      public_id, credential_id, user_id, course_id, track_id, enrollment_id,
      student_name, course_title, issued_at, completion_verified_at,
      final_score, policy_version, status, supersedes_id, issued_by_id,
      issued_automatically, pdf_file, created_at, updated_at
    ) VALUES (
      ${mintedPublicId}, ${mintedCredentialId}, ${uid}, null, ${num(track.id)}, null,
      ${name}, ${String(track.title)}, now(), now(), null, 1, 'active',
      null, null, true, '', now(), now()
    )
    ON CONFLICT (public_id) DO NOTHING
    RETURNING id, public_id, credential_id, status
  `;
  if (!inserted[0]) return c.json({ detail: "Certificate could not be issued." }, 409);
  const publicId = String(inserted[0].public_id);
  const credentialId = String(inserted[0].credential_id);
  const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(credentialId)}`;
  const apiBase = (c.env.BACKEND_URL ?? applicationBaseUrl(c.env)).replace(/\/+$/, "");
  return c.json({
    ...inserted[0],
    verification_url: verificationUrl,
    pdf_url: `${apiBase}/api/certificates/${encodeURIComponent(publicId)}/download/?format=pdf`,
    png_url: `${apiBase}/api/certificates/${encodeURIComponent(publicId)}/download/?format=png`,
    qr_data_url: await QRCode.toDataURL(verificationUrl, { width: 240, margin: 1 }),
    issuer: "Code Yaar Academy",
  }, 201);
});

certificates.get("/certificates/:identifier/download/", requireAuth, async (c) => {
  const identifier = c.req.param("identifier") ?? "";
  const format = (c.req.query("format") ?? "pdf").toLowerCase();
  if (format !== "pdf" && format !== "png") {
    return c.json({ detail: "Download format must be pdf or png." }, 400);
  }
  const sql = getSql(c.env);
  const uid = Number(c.get("userId"));
  const rows = await sql`
    SELECT cert.*, u.is_staff
    FROM certificates_certificate cert
    JOIN auth_user u ON u.id = cert.user_id
    WHERE cert.public_id = ${identifier}
       OR lower(cert.credential_id) = lower(${identifier})
    LIMIT 1
  `;
  const cert = rows[0];
  if (!cert) return c.json({ detail: "Not found." }, 404);
  if (num(cert.user_id) !== uid && c.get("role") !== "admin") {
    return c.json({ detail: "Not allowed." }, 403);
  }
  const safe = (value: unknown) =>
    String(value ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
  const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(String(cert.credential_id))}`;
  if (format === "png") {
    const png = await QRCode.toBuffer(verificationUrl, {
      type: "png",
      width: 512,
      margin: 2,
      errorCorrectionLevel: "M",
    });
    const pngBuffer = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
    return c.body(pngBuffer, 200, {
      "Content-Type": "image/png",
      "Content-Disposition": `attachment; filename="code-yaar-${safe(cert.credential_id)}.png"`,
    });
  }
  const issuedDate = cert.issued_at
    ? new Date(String(cert.issued_at)).toISOString().slice(0, 10)
    : "";
  const qr = QRCode.create(verificationUrl, { errorCorrectionLevel: "M" });
  const qrSize = qr.modules.size;
  const qrScale = 3;
  const qrX = 390;
  const qrY = 620;
  const qrCommands: string[] = ["q", "0 g"];
  for (let y = 0; y < qrSize; y += 1) {
    for (let x = 0; x < qrSize; x += 1) {
      if (qr.modules.get(x, y)) {
        const px = qrX + x * qrScale;
        const py = qrY - y * qrScale;
        qrCommands.push(`${px} ${py} ${qrScale} ${qrScale} re f`);
      }
    }
  }
  qrCommands.push("Q");
  const stream = [
    "BT",
    "/F1 28 Tf",
    "72 720 Td",
    `(CODE YAAR CERTIFICATE) Tj`,
    "/F1 18 Tf",
    "0 -60 Td",
    `(${safe(cert.course_title)}) Tj`,
    "/F1 14 Tf",
    "0 -40 Td",
    `(Awarded to ${safe(cert.student_name)}) Tj`,
    "0 -30 Td",
    `(Credential ID: ${safe(cert.credential_id)}) Tj`,
    "0 -24 Td",
    `(Issue date: ${safe(issuedDate)}) Tj`,
    "0 -24 Td",
    `(Verify: ${safe(verificationUrl)}) Tj`,
    "ET",
    ...qrCommands,
    "BT",
    "/F1 9 Tf",
    "390 605 Td",
    "(SCAN TO VERIFY) Tj",
    "ET",
  ].join("\n");
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `5 0 obj\n<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];
  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += object;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const pdfBuffer = new TextEncoder().encode(pdf).buffer as ArrayBuffer;
  return c.body(pdfBuffer, 200, {
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="code-yaar-${safe(cert.credential_id)}.pdf"`,
  });
});

certificates.get("/certificates/verify/:identifier/", async (c) => {
  const identifier = c.req.param("identifier");
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT cert.*, c.slug AS course_slug, t.slug AS track_slug
    FROM certificates_certificate cert
    LEFT JOIN learning_course c ON c.id = cert.course_id
    LEFT JOIN learning_careertrack t ON t.id = cert.track_id
    WHERE cert.public_id = ${identifier}
       OR lower(cert.credential_id) = lower(${identifier})
    LIMIT 1
  `;
  const cert = rows[0];
  if (!cert) {
    return c.json({ valid: false, found: false, detail: "No certificate matches this identifier." }, 404);
  }
  const verificationUrl = `${applicationBaseUrl(c.env)}/verify/certificate/${encodeURIComponent(String(cert.credential_id))}`;
  const qrDataUrl = cert.status === "active"
    ? await QRCode.toDataURL(verificationUrl, { width: 240, margin: 1 })
    : "";
  return c.json({
    valid: cert.status === "active",
    found: true,
    credential_id: String(cert.credential_id),
    student_name: String(cert.student_name),
    course_title: String(cert.course_title),
    issued_at: String(cert.issued_at),
    completion_verified_at: cert.completion_verified_at ? String(cert.completion_verified_at) : null,
    status: String(cert.status),
    revoked: cert.status === "revoked",
    superseded: cert.status === "superseded",
    issuer: "Code Yaar Academy",
    verification_url: verificationUrl,
    qr_data_url: qrDataUrl,
    course_slug: cert.course_slug ?? null,
    track_slug: cert.track_slug ?? null,
  });
});

certificates.get("/admin/certificates/", requireAdmin, async (c) => {
  const sql = getSql(c.env);
  const rows = await sql`
    SELECT cert.*, u.username, u.email,
           c.slug AS course_slug, t.slug AS track_slug
    FROM certificates_certificate cert
    JOIN auth_user u ON u.id = cert.user_id
    LEFT JOIN learning_course c ON c.id = cert.course_id
    LEFT JOIN learning_careertrack t ON t.id = cert.track_id
    ORDER BY cert.issued_at DESC
  `;
  return c.json({ count: rows.length, results: rows });
});

certificates.post("/admin/certificates/:id/revoke/", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const sql = getSql(c.env);
  const rows = await sql`
    UPDATE certificates_certificate
    SET status = 'revoked', updated_at = now()
    WHERE id = ${id} AND status = 'active'
    RETURNING *
  `;
  if (!rows[0]) return c.json({ detail: "Certificate not found or already revoked." }, 404);
  return c.json(rows[0]);
});

export default certificates;
