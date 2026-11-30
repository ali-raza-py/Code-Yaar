import postgres from "postgres";
import type { Env } from "../types";
import { databaseUrl } from "../config/env";

type Sql = ReturnType<typeof postgres>;

let client: Sql | null = null;

/**
 * One postgres.js client per Worker instance. Hyperdrive already pools
 * connections, so we keep `max` small and disable prepared statements
 * (transaction-pooling friendly, matching the current Supabase setup).
 */
export function getSql(env: Env): Sql {
  if (client) return client;
  client = postgres(databaseUrl(env), {
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    fetch_types: false,
  });
  return client;
}

export async function closeSql(): Promise<void> {
  if (client) {
    await client.end({ timeout: 5 });
    client = null;
  }
}

export type { Sql };
