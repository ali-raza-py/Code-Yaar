import type { Env } from "../types";

export async function putR2Object(
  env: Env,
  key: string,
  body: ArrayBuffer,
  contentType: string,
): Promise<void> {
  if (!env.R2_BUCKET) throw new Error("R2_BUCKET is not configured");
  await env.R2_BUCKET.put(key, body, { httpMetadata: { contentType } });
}

export async function deleteR2Object(env: Env, key: string): Promise<void> {
  if (!env.R2_BUCKET) throw new Error("R2_BUCKET is not configured");
  await env.R2_BUCKET.delete(key);
}

export function buildMediaUrl(env: Env, key: unknown): string {
  const text = String(key ?? "");
  if (!text) return "";
  if (text.startsWith("http://") || text.startsWith("https://")) return text;
  const base = (env.BACKEND_URL ?? env.FRONTEND_URL ?? "").replace(/\/+$/, "");
  return `${base}/media/${text.replace(/^\/+/, "")}`;
}

export function validateImageUpload(file: File): {
  ok: true;
  ext: string;
  contentType: string;
} | {
  ok: false;
  detail: string;
} {
  const contentType = file.type.toLowerCase();
  const allowed: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  };
  if (!allowed[contentType]) {
    return { ok: false, detail: "Upload a JPEG, PNG, or WebP image." };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { ok: false, detail: "Image files must be 5 MB or smaller." };
  }
  return { ok: true, ext: allowed[contentType], contentType };
}
