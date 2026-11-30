/**
 * Small coercion helpers shared by the read modules.
 *
 * postgres.js returns `bigint` columns as strings and `json`/`jsonb` columns
 * may arrive as either parsed values or text depending on connection settings,
 * so every row value goes through these helpers instead of blind casts.
 */

export function asInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  }
  return 0;
}

export function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asBoolean(value: unknown): boolean {
  return value === true || value === "t" || value === 1 || value === "1";
}

export function asJsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** ISO timestamp for a Date/string column, or null when unset. */
export function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function isoOrEmpty(value: unknown): string {
  return isoOrNull(value) ?? "";
}

/**
 * Absolute media URL. Uploaded files are stored as media-relative paths, so a
 * Django-era root-relative path is resolved against the public backend origin.
 * Returns null when the column is empty (cover images), mirroring Django.
 */
export function mediaUrl(
  value: unknown,
  baseUrl: string,
): string | null {
  const text = asText(value);
  if (!text) return null;
  if (text.startsWith("http://") || text.startsWith("https://")) return text;
  const path = text.startsWith("/") ? text : `/${text}`;
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

/** Avatar URLs return '' when unset (the frontend falls back to initials). */
export function avatarUrl(value: unknown, baseUrl: string): string {
  return mediaUrl(value, baseUrl) ?? "";
}

export interface TextbookReference {
  source_type: string;
  verification_status: string;
  board: string;
  class: string;
  unit: string;
  topic: string;
  pages: string;
  label: string;
}

/** Null for content that is not textbook-derived, matching Django. */
export function textbookReference(row: Record<string, unknown>): TextbookReference | null {
  const sourceType = asText(row.source_type);
  if (!sourceType) return null;
  const unit = asText(row.textbook_unit);
  const topic = asText(row.textbook_topic);
  const pages = asText(row.textbook_pages);
  const label = [unit, topic].filter(Boolean).join(" > ");
  return {
    source_type: sourceType,
    verification_status: asText(row.verification_status),
    board: asText(row.textbook_board),
    class: asText(row.textbook_class),
    unit,
    topic,
    pages,
    label: label && pages ? `${label} (p. ${pages})` : label,
  };
}

const TRACK_CATEGORY_LABELS: Record<string, string> = {
  school_board: "School & Board Education",
  programming: "Programming",
  web: "Web Development",
  ai: "Artificial Intelligence",
  other: "Other",
};

export function trackCategoryLabel(category: string): string {
  return TRACK_CATEGORY_LABELS[category] ?? category;
}
