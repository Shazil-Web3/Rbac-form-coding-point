// Small typed wrappers around the pool, so routes do not repeat `const [rows] = await ...; rows[0]`.
// Works with either the pool or a transaction connection.
import type { DatabaseExecutor, QueryParams, WriteResult } from "../types/databasePool";

/** SELECT many rows: `const users = await selectRows<UserRow>(pool, "SELECT * FROM users WHERE org = ?", [orgId])`. */
export async function selectRows<Row>(db: DatabaseExecutor, sql: string, params?: QueryParams): Promise<Row[]> {
  const [rows] = await db.query<Row[]>(sql, params);
  return rows;
}

/** SELECT one row, or null when nothing matches. */
export async function selectFirstRow<Row>(db: DatabaseExecutor, sql: string, params?: QueryParams): Promise<Row | null> {
  const rows = await selectRows<Row>(db, sql, params);
  return rows[0] ?? null;
}

/** INSERT / UPDATE / DELETE: returns insertId and affectedRows. */
export async function runWrite(db: DatabaseExecutor, sql: string, params?: QueryParams): Promise<WriteResult> {
  const [result] = await db.query<WriteResult>(sql, params);
  return result;
}
