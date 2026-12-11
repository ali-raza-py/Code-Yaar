import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";

export interface CertificateRenderData {
  public_id: string;
  credential_id: string;
  student_name: string;
  course_title: string;
  issued_at: string;
  final_score: number | null;
  verification_url: string;
}

export async function qrSvgDataUrl(text: string): Promise<string> {
  try {
    const svg = await QRCode.toString(text, {
      type: "svg",
      margin: 1,
      width: 160,
      color: { dark: "#0f172a", light: "#ffffff" },
    });
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  } catch {
    return "";
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates an official landscape A4 certificate PDF using pdf-lib.
 * Runs natively in Cloudflare Workers V8 isolates without ReportLab.
 */
export async function renderCertificatePdf(
  cert: CertificateRenderData,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  // Landscape A4: 841.89 x 595.28 pt
  const page = doc.addPage([841.89, 595.28]);
  const { width, height } = page.getSize();

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  // Background & double border
  page.drawRectangle({
    x: 0,
    y: 0,
    width,
    height,
    color: rgb(0.985, 0.988, 0.995),
  });
  page.drawRectangle({
    x: 24,
    y: 24,
    width: width - 48,
    height: height - 48,
    borderColor: rgb(0.06, 0.09, 0.16),
    borderWidth: 2,
  });
  page.drawRectangle({
    x: 32,
    y: 32,
    width: width - 64,
    height: height - 64,
    borderColor: rgb(0.22, 0.74, 0.97),
    borderWidth: 1,
  });

  const centerText = (
    text: string,
    y: number,
    size: number,
    font: typeof fontBold,
    color = rgb(0.06, 0.09, 0.16),
  ) => {
    const textWidth = font.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: (width - textWidth) / 2,
      y,
      size,
      font,
      color,
    });
  };

  centerText(
    "CODE YAAR ACADEMY",
    height - 92,
    14,
    fontBold,
    rgb(0.02, 0.52, 0.78),
  );
  centerText("CERTIFICATE OF COMPLETION", height - 140, 30, fontBold);
  centerText(
    "This is to certify that",
    height - 195,
    14,
    fontRegular,
    rgb(0.39, 0.45, 0.55),
  );

  centerText(cert.student_name, height - 248, 32, fontBold);

  centerText(
    "has successfully completed the course",
    height - 295,
    14,
    fontRegular,
    rgb(0.39, 0.45, 0.55),
  );
  centerText(
    cert.course_title,
    height - 340,
    22,
    fontBold,
    rgb(0.09, 0.14, 0.24),
  );

  const issuedDate = cert.issued_at ? cert.issued_at.slice(0, 10) : "";
  const scoreLabel =
    cert.final_score != null ? `Final Assessment: ${cert.final_score}%` : "Verified Completion";
  centerText(
    `${scoreLabel}   •   Issued: ${issuedDate}`,
    height - 388,
    12,
    fontRegular,
    rgb(0.39, 0.45, 0.55),
  );

  page.drawText(`Credential ID: ${cert.credential_id}`, {
    x: 56,
    y: 66,
    size: 10,
    font: fontMono,
    color: rgb(0.28, 0.33, 0.41),
  });
  page.drawText(`Verify: ${cert.verification_url}`, {
    x: 56,
    y: 50,
    size: 9,
    font: fontRegular,
    color: rgb(0.39, 0.45, 0.55),
  });

  return doc.save();
}

export function renderCertificateSvg(cert: CertificateRenderData): string {
  const issuedDate = cert.issued_at ? cert.issued_at.slice(0, 10) : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#0f172a" />
  <rect x="28" y="28" width="1144" height="574" rx="16" fill="none" stroke="#38bdf8" stroke-width="2" />
  <text x="600" y="105" text-anchor="middle" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="18" font-weight="700" letter-spacing="3">CODE YAAR ACADEMY</text>
  <text x="600" y="170" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-size="40" font-weight="700">CERTIFICATE OF COMPLETION</text>
  <text x="600" y="240" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="20">Awarded to</text>
  <text x="600" y="305" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="42" font-weight="700">${escapeXml(cert.student_name)}</text>
  <text x="600" y="365" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="20">for completing</text>
  <text x="600" y="420" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="28" font-weight="600">${escapeXml(cert.course_title)}</text>
  <text x="72" y="555" fill="#94a3b8" font-family="monospace" font-size="15">ID: ${escapeXml(cert.credential_id)}</text>
  <text x="1128" y="555" text-anchor="end" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="15">Issued ${escapeXml(issuedDate)}</text>
</svg>`;
}
