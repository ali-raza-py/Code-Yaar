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
  is_superuser?: boolean;
}

export interface RefreshClaims {
  sub: string;
  jti: string;
  exp: number;
}

export async function signAccessToken(
  env: Env,
  claims: AccessClaims,
): Promise<string> {
  const minutes = Number(env.ACCESS_TOKEN_TTL_MINUTES ?? "15");
  return new SignJWT({ ...claims, token_type: "access" })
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
    if (payload.token_type && payload.token_type !== "access") return null;
    return {
      sub: payload.sub,
      role: typeof payload.role === "string" ? payload.role : undefined,
      email_verified:
        typeof payload.email_verified === "boolean"
          ? payload.email_verified
          : undefined,
      is_superuser:
        typeof payload.is_superuser === "boolean"
          ? payload.is_superuser
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function signRefreshToken(
  env: Env,
  userId: string,
  jti: string = crypto.randomUUID(),
): Promise<{ token: string; jti: string; expiresAt: Date }> {
  const days = Number(env.REFRESH_TOKEN_TTL_DAYS ?? "14");
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const token = await new SignJWT({ token_type: "refresh" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(ISSUER)
    .setSubject(userId)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${days}d`)
    .sign(secret(env));
  return { token, jti, expiresAt };
}

export async function verifyRefreshToken(
  env: Env,
  token: string,
): Promise<RefreshClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret(env), {
      issuer: ISSUER,
    });
    if (!payload.sub || !payload.jti || !payload.exp) return null;
    if (payload.token_type !== "refresh") return null;
    return {
      sub: payload.sub,
      jti: payload.jti,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}
