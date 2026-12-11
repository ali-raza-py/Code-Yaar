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

export interface RefreshClaims {
  sub: string;
  jti: string;
  expiresAt: Date;
  token: string;
}

export async function signRefreshToken(
  env: Env,
  subject: string,
): Promise<RefreshClaims> {
  const days = Number(env.REFRESH_TOKEN_TTL_DAYS ?? "14");
  const jti = crypto.randomUUID();
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const token = await new SignJWT({ jti })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(ISSUER)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(secret(env));
  return { sub: subject, jti, expiresAt: expires, token };
}

export interface VerifiedRefreshClaims {
  sub: string;
  jti: string;
}

export async function verifyRefreshToken(
  env: Env,
  token: string,
): Promise<VerifiedRefreshClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret(env), { issuer: ISSUER });
    if (!payload.sub || typeof payload.jti !== "string") return null;
    return { sub: payload.sub, jti: payload.jti };
  } catch {
    return null;
  }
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
