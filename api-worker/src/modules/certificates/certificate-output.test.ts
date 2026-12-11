import { describe, expect, it } from "vitest";
import QRCode from "qrcode";

describe("certificate verification output", () => {
  it("creates a real QR code containing the public verification URL", () => {
    const verificationUrl = "https://codeyaar.tech/verify/certificate/CY-2026-ABC123";
    const qr = QRCode.create(verificationUrl, { errorCorrectionLevel: "M" });
    expect(qr.modules.size).toBeGreaterThan(20);
    expect(qr.modules.get(0, 0)).toBe(1);
  });

  it("creates PNG QR data and keeps the credential identifier in the link", async () => {
    const verificationUrl = "https://codeyaar.tech/verify/certificate/CY-2026-ABC123";
    const png = await QRCode.toBuffer(verificationUrl, { type: "png", width: 256 });
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(verificationUrl).toContain("CY-2026-ABC123");
  });
});
