import type { Context } from "hono";

export interface PageQuery {
  page: number;
  pageSize: number;
  offset: number;
}

/**
 * Parse DRF-compatible pagination parameters. The existing frontend reads
 * `count`/`next`/`previous`/`results`, and current code sends `page` and
 * optionally `page_size`, so both are honoured with the same PAGE_SIZE=100
 * fallback the Django settings use.
 */
export function parsePage(c: Context): PageQuery {
  const rawPage = Number(c.req.query("page") ?? "1");
  const rawSize = Number(c.req.query("page_size") ?? "100");
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.min(Math.floor(rawSize), 500) : 100;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

/** Build a DRF-shaped paginated envelope. */
export function paginate<T>(
  c: Context,
  total: number,
  results: T[],
  { page, pageSize }: PageQuery,
): Paginated<T> {
  const base = new URL(c.req.url);
  const link = (target: number) => {
    const url = new URL(base.toString());
    url.searchParams.set("page", String(target));
    if (pageSize !== 100) url.searchParams.set("page_size", String(pageSize));
    return url.toString();
  };
  const hasNext = page * pageSize < total;
  const hasPrev = page > 1;
  return {
    count: total,
    next: hasNext ? link(page + 1) : null,
    previous: hasPrev ? link(page - 1) : null,
    results,
  };
}
