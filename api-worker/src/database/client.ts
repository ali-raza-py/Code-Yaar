import postgres from "postgres";
import type { Env } from "../types";
import { databaseUrl } from "../config/env";

type Sql = ReturnType<typeof postgres>;

/**
 * One postgres.js client per request. Cloudflare Workers forbids reusing I/O
 * objects (sockets, streams) across request handlers, so we must not cache a
 * client globally. Hyperdrive pools connections behind the connection string,
 * so a short-lived client per request is cheap and safe.
 */
export function getSql(env: Env): Sql {
  return postgres(databaseUrl(env), {
    max: 1,
    idle_timeout: 10,
    connect_timeout: 10,
    prepare: false,
    fetch_types: false,
  });
}

export async function closeSql(): Promise<void> {
  // No global client to close; each request's client is short-lived.
}

export type { Sql };
