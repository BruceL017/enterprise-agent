import pg from "pg";
import type { QueryResultRow } from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10
});

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}

export async function getAdminUserId() {
  const result = await query<{ id: string }>("SELECT id FROM users WHERE email = $1 LIMIT 1", ["admin@local"]);
  return result.rows[0]?.id ?? null;
}
