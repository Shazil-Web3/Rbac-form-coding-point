// Type of the database object exported by config/pg.js. It copies the mysql2 API
// (query/execute return [rows, fields], insert/update return an info object) so existing routes keep working.
import type { FieldDef, Pool } from "pg";

export type QueryParams = unknown[];

/** What INSERT / UPDATE / DELETE return as the first tuple item. */
export interface WriteResult {
  insertId: number;
  affectedRows: number;
  changedRows: number;
  rows: unknown[];
}

/**
 * Shared by the pool and by a single connection taken from the pool.
 * Like mysql2, you say what the first tuple item is:
 *   const [users] = await pool.query<UserRow[]>("SELECT * FROM users WHERE id = ?", [id]);
 *   const [result] = await pool.query<WriteResult>("DELETE FROM users WHERE id = ?", [id]);
 * Without a type argument the result is `any`, so unconverted code keeps compiling.
 */
export interface DatabaseExecutor {
  query<Result = any>(sql: string, params?: QueryParams): Promise<[Result, FieldDef[] | undefined]>;
  execute<Result = any>(sql: string, params?: QueryParams): Promise<[Result, FieldDef[] | undefined]>;
}

/** A single connection used for transactions (pool.getConnection()). */
export interface DatabaseConnection extends DatabaseExecutor {
  beginTransaction(): Promise<unknown>;
  commit(): Promise<unknown>;
  rollback(): Promise<unknown>;
  release(): void;
  end(): void;
}

export interface DatabasePool extends DatabaseExecutor {
  getConnection(): Promise<DatabaseConnection>;
  end(): Promise<void>;
  /** The unwrapped pg pool, for code that needs plain Postgres (no MySQL translation). */
  raw: Pool;
}
