import { SignJWT, jwtVerify } from "jose";
import type { Env } from "../../types";

const encoder = new TextEncoder();
const ISSUER = "codeyaar-api";

function secret(env: Env): Uint8Array {
  if (!env.AUTH_SECRET) throw new Error("AUTH_SECRET is not configured");
  return encoder.encode(env.AUTH_SECRET);
}

export interface AccessClaims {
  sub: string; // user id
  role?: string;
  email_verified?: boolean;
}

export async function signAccessToken(
  env: Env,
  claims: AccessClaims,
): Promise<string> {
  const minutes = Number(env.ACCESS_TOKEN_TTL_MINUTES ?? "15");
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${minutes}m`)
    .sign(secret(env));
}

export async function verifyAccessToken(
  env: Env,
  token: string,
): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret(env), {
      issuer: ISSUER,
    });
    if (!payload.sub) return null;
    return {
      sub: payload.sub,
      role: typeof payload.role === "string" ? payload.role : undefined,
      email_verified:
        typeof payload.email_verified === "boolean"
          ? payload.email_verified
          : undefined,
    };
  } catch {
    return null;
  }
}
