import type { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getSql } from "../../database/client";
import { parsePage, paginate } from "../../utils/pagination";

type Row = Record<string, any>;

export interface CrudConfig {
  path: string;
  table: string;
  idColumn?: string;
  orderBy?: string;
  searchColumns?: string[];
  writableColumns: string[];
  readOnly?: boolean;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeRow(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Registers DRF-compatible list/retrieve (and create/update/delete when writable)
 * endpoints for an admin-managed PostgreSQL table.
 * All table and column identifiers come strictly from static CrudConfig definitions.
 */
export function registerCrudRoutes(router: Hono<AppEnv>, cfg: CrudConfig): void {
  const idCol = cfg.idColumn ?? "id";
  const orderBy = cfg.orderBy ?? `${idCol} DESC`;
  const allowedCols = new Set(cfg.writableColumns);

  router.get(`/${cfg.path}/`, async (c) => {
    const sql = getSql(c.env);
    const pageQuery = parsePage(c);
    const { pageSize, offset } = pageQuery;
    const search = c.req.query("search")?.trim() ?? "";

    const params: unknown[] = [];
    let whereClause = "";
    if (search && cfg.searchColumns && cfg.searchColumns.length > 0) {
      params.push(`%${search}%`);
      const conds = cfg.searchColumns.map((col) => `${col}::text ILIKE $1`);
      whereClause = `WHERE (${conds.join(" OR ")})`;
    }

    const countRows = await (sql.unsafe as any)(
      `SELECT count(*)::int AS total FROM ${cfg.table} ${whereClause}`,
      params,
    );
    const total = num(countRows[0]?.total);

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rows = await (sql.unsafe as any)(
      `SELECT * FROM ${cfg.table} ${whereClause} ORDER BY ${orderBy} LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, pageSize, offset],
    );

    return c.json(paginate(c, total, rows.map(normalizeRow), pageQuery));
  });

  router.get(`/${cfg.path}/:id/`, async (c) => {
    const sql = getSql(c.env);
    const id = c.req.param("id") ?? "";
    const rows = await (sql.unsafe as any)(
      `SELECT * FROM ${cfg.table} WHERE ${idCol}::text = $1 LIMIT 1`,
      [id],
    );
    const row = rows[0];
    if (!row) return c.json({ detail: "Not found." }, 404);
    return c.json(normalizeRow(row));
  });

  if (cfg.readOnly) return;

  router.post(`/${cfg.path}/`, async (c) => {
    const sql = getSql(c.env);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const cols: string[] = [];
    const placeholders: string[] = [];
    const vals: unknown[] = [];

    for (const [k, v] of Object.entries(body)) {
      if (!allowedCols.has(k)) continue;
      cols.push(k);
      vals.push(
        v !== null && typeof v === "object" ? JSON.stringify(v) : v,
      );
      placeholders.push(`$${vals.length}`);
    }
    if (cols.length === 0) {
      return c.json({ detail: "No valid fields provided." }, 400);
    }

    const rows = await (sql.unsafe as any)(
      `INSERT INTO ${cfg.table} (${cols.join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING *`,
      vals,
    );
    return c.json(normalizeRow(rows[0]!), 201);
  });

  const handleUpdate = async (c: any) => {
    const sql = getSql(c.env);
    const id = c.req.param("id") ?? "";
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const sets: string[] = [];
    const vals: unknown[] = [id];

    for (const [k, v] of Object.entries(body)) {
      if (!allowedCols.has(k)) continue;
      vals.push(
        v !== null && typeof v === "object" ? JSON.stringify(v) : v,
      );
      sets.push(`${k} = $${vals.length}`);
    }
    if (sets.length === 0) {
      const existing = await (sql.unsafe as any)(
        `SELECT * FROM ${cfg.table} WHERE ${idCol}::text = $1 LIMIT 1`,
        [id],
      );
      if (!existing[0]) return c.json({ detail: "Not found." }, 404);
      return c.json(normalizeRow(existing[0]));
    }

    const rows = await (sql.unsafe as any)(
      `UPDATE ${cfg.table} SET ${sets.join(", ")} WHERE ${idCol}::text = $1 RETURNING *`,
      vals,
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    return c.json(normalizeRow(rows[0]));
  };

  router.patch(`/${cfg.path}/:id/`, handleUpdate);
  router.put(`/${cfg.path}/:id/`, handleUpdate);

  router.delete(`/${cfg.path}/:id/`, async (c) => {
    const sql = getSql(c.env);
    const id = c.req.param("id") ?? "";
    const rows = await (sql.unsafe as any)(
      `DELETE FROM ${cfg.table} WHERE ${idCol}::text = $1 RETURNING ${idCol}`,
      [id],
    );
    if (!rows[0]) return c.json({ detail: "Not found." }, 404);
    return c.body(null, 204);
  });
}
