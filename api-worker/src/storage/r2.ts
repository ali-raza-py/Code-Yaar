import type { Env } from "../types";

/**
 * Cloudflare R2 storage helper for uploaded media and generated assets.
 * Replaces Django's local MEDIA_ROOT filesystem storage.
 */

const ALLOWED_IMAGE_TYPES = new Map<string, string>([
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB

export function requireR2(env: Env): R2Bucket {
  if (!env.R2_BUCKET) {
    throw new Error("R2_BUCKET binding is not configured");
  }
  return env.R2_BUCKET;
}

export function buildMediaUrl(env: Env, key: string | null | undefined): string | null {
  if (!key) return null;
  const trimmed = String(key).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  const cleanKey = trimmed.replace(/^\/+/, "");
  if (env.MEDIA_URL) {
    return `${env.MEDIA_URL.replace(/\/+$/, "")}/${cleanKey}`;
  }
  const backend = (env.BACKEND_URL ?? "").replace(/\/+$/, "");
  return backend ? `${backend}/media/${cleanKey}` : `/media/${cleanKey}`;
}

export function validateImageUpload(
  file: File,
  maxBytes: number = MAX_IMAGE_BYTES,
): { ok: true; ext: string; contentType: string } | { ok: false; detail: string } {
  const ext = ALLOWED_IMAGE_TYPES.get(file.type.toLowerCase());
  if (!ext) {
    return {
      ok: false,
      detail: "Unsupported image format. Upload a JPEG, PNG, WebP, or GIF image.",
    };
  }
  if (file.size <= 0 || file.size > maxBytes) {
    return {
      ok: false,
      detail: `Image must be between 1 byte and ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
    };
  }
  return { ok: true, ext, contentType: file.type.toLowerCase() };
}

export async function putR2Object(
  env: Env,
  key: string,
  body: ArrayBuffer | Uint8Array | ReadableStream | string,
  contentType: string,
): Promise<void> {
  const bucket = requireR2(env);
  await bucket.put(key.replace(/^\/+/, ""), body, {
    httpMetadata: { contentType },
  });
}

export async function getR2Object(
  env: Env,
  key: string,
): Promise<R2ObjectBody | null> {
  const bucket = requireR2(env);
  return bucket.get(key.replace(/^\/+/, ""));
}

export async function deleteR2Object(env: Env, key: string): Promise<void> {
  const bucket = requireR2(env);
  await bucket.delete(key.replace(/^\/+/, ""));
}
