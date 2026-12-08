/**
 * Django-compatible password verification.
 *
 * Existing users' passwords are stored by Django as strings such as:
 *   pbkdf2_sha256$870000$<salt>$<base64-hash>
 * This module verifies those hashes without changing any stored password, so
 * every existing account keeps working after the backend cutover. New
 * passwords are written in the same pbkdf2_sha256 format.
 *
 * Other Django hashers (argon2, scrypt, bcrypt) are not enabled in the current
 * settings, so only pbkdf2_sha256 needs native support. A hash in another
 * format fails closed (returns false) rather than being treated as valid.
 */

/**
 * Iteration count for new hashes. Existing Django records use 870,000 or
 * 1,500,000 iterations; the Workers runtime refuses PBKDF2 above 100,000, so
 * those accounts must reset their password once (see needsPasswordReset).
 */
const DEFAULT_ITERATIONS = 100000;
/** Workerd's hard cap for crypto.subtle PBKDF2. */
const MAX_VERIFIABLE_ITERATIONS = 100000;
const ALGO = "pbkdf2_sha256";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

async function pbkdf2(
  password: string,
  salt: string,
  iterations: number,
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(salt),
      iterations,
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

/** Verify a plaintext password against a stored Django hash. */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 4) return false;
  const [algo, iterationsRaw, salt, hashB64] = parts;
  if (algo !== ALGO) return false;
  const iterations = Number(iterationsRaw);
  if (!Number.isFinite(iterations) || iterations <= 0) return false;
  // The Workers WebCrypto implementation refuses PBKDF2 above 100,000
  // iterations, so a legacy hash cannot be checked here at all.
  if (iterations > MAX_VERIFIABLE_ITERATIONS) return false;
  const expected = fromBase64(hashB64!);
  const actual = await pbkdf2(password, salt!, iterations);
  return constantTimeEqual(actual, expected);
}

/** Hash a plaintext password in the same format Django uses. */
export async function hashPassword(
  password: string,
  iterations = DEFAULT_ITERATIONS,
): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(12));
  const salt = toBase64(saltBytes)
    .replace(/\+/g, "")
    .replace(/\//g, "")
    .replace(/=/g, "")
    .slice(0, 22);
  const hash = await pbkdf2(password, salt, iterations);
  return `${ALGO}$${iterations}$${salt}$${toBase64(hash)}`;
}

/** True when a stored hash uses a hasher this module cannot verify. */
export function needsUnsupportedHasher(stored: string | null | undefined): boolean {
  return !!stored && !stored.startsWith(`${ALGO}$`);
}

/**
 * True when the stored hash was created with a higher iteration count than the
 * Workers runtime can verify. Those accounts must set a new password once.
 */
export function needsPasswordReset(stored: string | null | undefined): boolean {
  if (!stored?.startsWith(`${ALGO}$`)) return false;
  const iterations = Number(stored.split("$")[1]);
  return Number.isFinite(iterations) && iterations > MAX_VERIFIABLE_ITERATIONS;
}
