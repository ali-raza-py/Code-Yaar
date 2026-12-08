import { describe, expect, it } from "vitest";
import { hashPassword, needsPasswordReset, verifyPassword } from "./password";

describe("Django password compatibility", () => {
  it("verifies the 100,000-iteration hashes this Worker writes", async () => {
    const hash = await hashPassword("CorrectHorseBatteryStaple!");
    await expect(verifyPassword("CorrectHorseBatteryStaple!", hash)).resolves.toBe(true);
    await expect(verifyPassword("not-the-password", hash)).resolves.toBe(false);
  });

  it("flags legacy hashes the Workers runtime cannot verify", async () => {
    // Real Django records from the old backend: 870,000 and 1,500,000 rounds.
    const legacy870 =
      "pbkdf2_sha256$870000$legacy-salt$xVic5BbPa+tj4hmClYzaXxJJ5NOTgAJjzKunkv+Cr+s=";
    const legacy1500 =
      "pbkdf2_sha256$1500000$legacy-salt$xVic5BbPa+tj4hmClYzaXxJJ5NOTgAJjzKunkv+Cr+s=";

    expect(needsPasswordReset(legacy870)).toBe(true);
    expect(needsPasswordReset(legacy1500)).toBe(true);
    // Fails closed instead of throwing (WebCrypto refuses >100,000 rounds).
    await expect(verifyPassword("CorrectHorseBatteryStaple!", legacy870)).resolves.toBe(false);
  });

  it("does not flag hashes it can verify", async () => {
    const hash = await hashPassword("CorrectHorseBatteryStaple!");
    expect(needsPasswordReset(hash)).toBe(false);
    expect(needsPasswordReset("!unusable")).toBe(false);
    expect(needsPasswordReset(null)).toBe(false);
  });
});
