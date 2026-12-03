// The one database entry point for the whole backend: a Postgres pool that talks like mysql2.
//
// Routes were written for MySQL (`pool.query(sql, [params])` returning `[rows, fields]`, `?` placeholders,
// `getConnection()` + beginTransaction/commit/rollback, `insertId`). Instead of rewriting every query at once,
// this file translates each query on the fly. It reads DATABASE_URL from .env.
import "dotenv/config";
import dns from "dns";
import net from "net";
import { Pool, PoolClient, types as pgTypes } from "pg";
import type { DatabaseConnection, DatabasePool, QueryParams } from "../types/databasePool";

// Neon publishes IPv6 addresses that many networks cannot reach; prefer IPv4 and don't race families.
dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamily(false);

// COUNT(*) / BIGINT come back as strings by default; mysql2 returned numbers.
pgTypes.setTypeParser(20, (value: string) => parseInt(value, 10));

// Postgres (Neon) runs in GMT/UTC and stores UTC wall-clock strings in TIMESTAMP WITHOUT TIME ZONE (OID 1114).
// Appending 'Z' prevents node-postgres from shifting timestamps by the local OS timezone offset.
pgTypes.setTypeParser(1114, (value: string) => {
  if (!value) return null;
  const normalized = value.includes("T") ? value : value.replace(" ", "T");
  return /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(normalized) ? new Date(normalized) : new Date(`${normalized}Z`);
});

// Issue #4: the app may ONLY connect as the Postgres role "app_runtime"
// (DATABASE_URL). Owner / migration_admin URLs must fail fast, never connect.
// RBAC stays untouched: it is app-level (per person), this is Postgres-level (per app).
const APP_DB_ROLE = "app_runtime";
const FORBIDDEN_APP_DB_ROLES = ["migration_admin", "neon_owner"];

function appDbUsername(): string | null {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;
  // postgres://user:pass@host/db — URL parses it; fall back to a regex for odd formats.
  try {
    return decodeURIComponent(new URL(connectionString).username) || null;
  } catch {
    const match = /^[a-z]+:\/\/([^/:@?#]+)/i.exec(connectionString);
    return match ? decodeURIComponent(match[1]) : null;
  }
}

let appRoleChecked = false;
// Throws with a clear message when DATABASE_URL is missing or is not app_runtime.
// Runs lazily on first query/connect (never at import) so typecheck/tests that only
// import this module are unaffected; every real query path calls it first.
function enforceAppRuntimeRole(): void {
  if (appRoleChecked) return;
  const username = appDbUsername();
  if (!username) {
    throw new Error(
      'FATAL: DATABASE_URL is missing or has no user. The app must connect as Postgres role "app_runtime".'
    );
  }
  if (username !== APP_DB_ROLE || FORBIDDEN_APP_DB_ROLES.includes(username)) {
    throw new Error(
      `FATAL: app DATABASE_URL uses Postgres role "${username}". The app must run ONLY as ` +
        `"${APP_DB_ROLE}" (migrations use MIGRATION_DATABASE_URL with "migration_admin" via ` +
        "`npm run migrate`). Refusing to connect."
    );
  }
  appRoleChecked = true;
}

// TLS follows the sslmode in DATABASE_URL (Neon: sslmode=verify-full; local Postgres: none).
// DB_SSL_REJECT_UNAUTHORIZED=false is an escape hatch for self-signed certificates.
const rawPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ...(process.env.DB_SSL_REJECT_UNAUTHORIZED === "false" ? { ssl: { rejectUnauthorized: false } } : {}),
  max: 15,
  connectionTimeoutMillis: 20000,
  // Neon (and routers on the way) drop connections that sit idle; keep-alive packets make that happen less often.
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  idleTimeoutMillis: 120000,
});

// A connection that is idle in the pool can die at any time (network drop, Neon closing it: "read ETIMEDOUT").
// pg reports that as an 'error' event on the pool, and an 'error' event nobody listens to crashes the whole server.
// Here it is only logged: the pool throws the dead connection away and opens a new one for the next query.
rawPool.on("error", (error) => {
  console.warn("⚠️ [Database] An idle connection was lost and will be replaced:", error.message);
});

// Anything that can run a Postgres query: the raw pool or one client taken from it.
type PgExecutor = Pick<Pool, "query">;

// ---------------------------------------------------------------------------
// Step 1: MySQL SQL text -> Postgres SQL text
// ---------------------------------------------------------------------------

interface TranslatedQuery {
  text: string;
  values: unknown[];
}

// Walks the SQL once, skipping quoted strings, turning `?` into $n and backticks into nothing
// (all identifiers are lowercase). Array params are expanded to ($1,$2,..) like mysql2 does.
function translate(sql: string, params: QueryParams = []): TranslatedQuery {
  const out: string[] = [];
  const values: unknown[] = [];
  let questionMarkCount = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"') {
      // Find the end of the quoted piece (handles \' escapes and doubled quotes).
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "\\" && ch === "'") { j += 2; continue; }
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) { j += 2; continue; }
          break;
        }
        j++;
      }
      const literal = sql.slice(i, j + 1);
      // MySQL allows "double quoted" strings; Postgres needs 'single quoted'.
      out.push(ch === '"' ? `'${literal.slice(1, -1).replace(/""/g, '"').replace(/'/g, "''")}'` : literal);
      i = j + 1;
    } else if (ch === "`") {
      i++;
    } else if (ch === "?") {
      out.push(placeholderFor(params[questionMarkCount++], values));
      i++;
    } else {
      out.push(ch);
      i++;
    }
  }
  let text = rewriteMysqlFunctions(out.join(""));
  if (/^\s*insert\s+ignore\b/i.test(sql)) text += " ON CONFLICT DO NOTHING";
  return { text, values };
}

// MySQL date format codes -> Postgres to_char codes.
const DATE_FORMAT_CODES: Record<string, string> = {
  "%Y": "YYYY", "%y": "YY", "%m": "MM", "%d": "DD", "%e": "FMDD", "%H": "HH24", "%h": "HH12", "%i": "MI",
  "%s": "SS", "%S": "SS", "%p": "AM", "%b": "Mon", "%M": "FMMonth", "%a": "Dy", "%W": "FMDay", "%T": "HH24:MI:SS",
};

// MySQL-only syntax that has a direct Postgres equivalent.
function rewriteMysqlFunctions(text: string): string {
  return text
    .replace(/\bDATE_FORMAT\(\s*((?:[^(),]|\([^()]*\))+),\s*'([^']*)'\s*\)/gi, (_match, expr: string, format: string) =>
      `to_char(${expr}, '${format.replace(/%[A-Za-z]/g, (code) => DATE_FORMAT_CODES[code] || code)}')`)
    .replace(/\bGROUP_CONCAT\(\s*((?:[^()]|\([^()]*\))+?)(?:\s+SEPARATOR\s+'([^']*)')?\s*\)/gi, (_match, expr: string, separator?: string) =>
      `string_agg((${expr.replace(/^DISTINCT\s+/i, "")})::text, '${separator === undefined ? "," : separator}')`)
    .replace(/\bINTERVAL\s+(\d+)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|YEAR)S?\b/gi, (_match, amount: string, unit: string) => `INTERVAL '${amount} ${unit.toLowerCase()}'`)
    .replace(/\bINTERVAL\s+(\$\d+|[a-z_][\w.]*)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|YEAR)S?\b/gi, (_match, amount: string, unit: string) => `(${amount}::int * INTERVAL '1 ${unit.toLowerCase()}')`)
    .replace(/\bDATE_(ADD|SUB)\(\s*((?:[^(),]|\([^()]*\))+),\s*(INTERVAL '[^']*'|\([^()]*\))\s*\)/gi, (_match, operation: string, date: string, interval: string) =>
      `(${date} ${operation.toUpperCase() === "ADD" ? "+" : "-"} ${interval})`)
    .replace(/\bCURDATE\(\)/gi, "CURRENT_DATE")
    .replace(/\bLIKE\b/gi, "ILIKE")
    .replace(/^(\s*INSERT)\s+IGNORE\b/i, "$1");
}

// Turns one `?` into $n. An array of arrays becomes a multi-row VALUES list, a flat array becomes ($1,$2,..).
function placeholderFor(param: unknown, values: unknown[]): string {
  if (Array.isArray(param) && param.length && param.every(Array.isArray)) {
    return param.map((row: unknown[]) => `(${row.map((item) => { values.push(item); return `$${values.length}`; }).join(", ")})`).join(", ");
  }
  if (Array.isArray(param)) {
    if (param.length === 0) { values.push(null); return `$${values.length}`; }
    return param.map((item) => { values.push(item); return `$${values.length}`; }).join(", ");
  }
  values.push(param);
  return `$${values.length}`;
}

// ---------------------------------------------------------------------------
// Step 2: table metadata (looked up once per table, then cached)
// ---------------------------------------------------------------------------

// INSERT needs RETURNING <pk> so callers can read insertId.
const primaryKeyCache = new Map<string, string | null>();
async function primaryKeyOf(executor: PgExecutor, table: string): Promise<string | null> {
  if (primaryKeyCache.has(table)) return primaryKeyCache.get(table)!;
  const result = await executor.query(
    `SELECT a.attname AS col FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
     WHERE i.indrelid=$1::regclass AND i.indisprimary`, [table]);
  const primaryKey = result.rows.length === 1 ? (result.rows[0].col as string) : null;
  primaryKeyCache.set(table, primaryKey);
  return primaryKey;
}

interface UniqueIndex {
  pk: boolean;
  cols: string[];
}

const uniqueIndexCache = new Map<string, UniqueIndex[]>();
async function uniqueIndexesOf(executor: PgExecutor, table: string): Promise<UniqueIndex[]> {
  if (uniqueIndexCache.has(table)) return uniqueIndexCache.get(table)!;
  const result = await executor.query(
    `SELECT i.indisprimary AS pk, array_agg(a.attname::text ORDER BY k.ord) AS cols
       FROM pg_index i
       CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
      WHERE i.indrelid=$1::regclass AND i.indisunique GROUP BY i.indexrelid, i.indisprimary`, [table]);
  uniqueIndexCache.set(table, result.rows as UniqueIndex[]);
  return result.rows as UniqueIndex[];
}

const columnNamesCache = new Map<string, Set<string>>();
async function columnNamesOf(executor: PgExecutor, table: string): Promise<Set<string>> {
  if (columnNamesCache.has(table)) return columnNamesCache.get(table)!;
  const result = await executor.query(
    "SELECT attname::text AS col FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped", [table]);
  const columns = new Set<string>(result.rows.map((row) => row.col as string));
  columnNamesCache.set(table, columns);
  return columns;
}

// ---------------------------------------------------------------------------
// Step 3: INSERT ... ON DUPLICATE KEY UPDATE  ->  INSERT ... ON CONFLICT DO UPDATE
// ---------------------------------------------------------------------------

// In ON CONFLICT DO UPDATE a bare column on the right-hand side is ambiguous (target vs EXCLUDED), so qualify it.
function qualifyRightHandSides(assignments: string, table: string, columns: Set<string>): string {
  const qualify = (rightHandSide: string): string =>
    rightHandSide.split(/('(?:[^']|'')*')/).map((part, index) =>
      index % 2 ? part : part.replace(/(?<![\w.$])([a-z_]\w*)\b(?!\s*\()/gi, (match, identifier: string) =>
        columns.has(identifier) && !/^excluded$/i.test(identifier) ? `${table}.${identifier}` : match)).join("");
  return assignments.split(/,(?=\s*\w+\s*=)/).map((assignment) => {
    const equalsIndex = assignment.indexOf("=");
    return `${assignment.slice(0, equalsIndex).trim()} = ${qualify(assignment.slice(equalsIndex + 1))}`;
  }).join(", ");
}

// Picks the unique key that the inserted columns cover and builds the ON CONFLICT clause from it.
async function convertOnDuplicateKey(executor: PgExecutor, text: string): Promise<string> {
  const match = /^([\s\S]*?INSERT\s+INTO\s+([a-z_0-9.]+)\s*\(([^)]*)\)[\s\S]*?)\s+ON\s+DUPLICATE\s+KEY\s+UPDATE\s+([\s\S]*)$/i.exec(text);
  if (!match) return text;
  const [, head, table, columnList, assignments] = match;
  const insertedColumns = columnList.split(",").map((column) => column.trim());
  const coveredIndexes = (await uniqueIndexesOf(executor, table)).filter((index) => index.cols.every((column) => insertedColumns.includes(column)));
  const conflictKey = coveredIndexes.find((index) => !index.pk) || coveredIndexes[0];
  if (!conflictKey) throw new Error(`ON DUPLICATE KEY on ${table}: no unique key covered by inserted columns`);
  // "UPDATE x = x" means "do nothing if it exists".
  const isNoOp = /^\s*(\w+)\s*=\s*\1\s*$/.test(assignments);
  if (isNoOp) return `${head} ON CONFLICT (${conflictKey.cols.join(", ")}) DO NOTHING`;
  const setClause = assignments.replace(/\bVALUES\(\s*(\w+)\s*\)/gi, "EXCLUDED.$1");
  return `${head} ON CONFLICT (${conflictKey.cols.join(", ")}) DO UPDATE SET ${qualifyRightHandSides(setClause, table, await columnNamesOf(executor, table))}`;
}

// ---------------------------------------------------------------------------
// Step 4: run the query and shape the answer like mysql2
// ---------------------------------------------------------------------------

async function runQuery(executor: PgExecutor, sql: string, params?: QueryParams): Promise<[any, any]> {
  enforceAppRuntimeRole();
  const translated = translate(sql, params);
  const text = await convertOnDuplicateKey(executor, translated.text);
  let finalText = text;

  // For INSERT without RETURNING, add RETURNING <pk> so we can report insertId.
  const insertMatch = /^\s*insert\s+(?:ignore\s+)?into\s+([a-z_0-9.]+)/i.exec(finalText);
  let primaryKey: string | null = null;
  if (insertMatch && !/\breturning\b/i.test(finalText)) {
    primaryKey = await primaryKeyOf(executor, insertMatch[1]);
    if (primaryKey) finalText += ` RETURNING ${primaryKey}`;
  }

  const result = await executor.query(finalText, translated.values as any[]);
  // SELECT (or an explicit RETURNING) -> [rows, fields]
  if (result.command === "SELECT" || (result.rows && result.rows.length && !primaryKey && /\breturning\b/i.test(finalText))) {
    return [result.rows, result.fields];
  }
  // INSERT / UPDATE / DELETE -> [{ insertId, affectedRows, ... }, undefined]
  const insertId = primaryKey && result.rows[0] ? result.rows[0][primaryKey] : 0;
  return [{ insertId, affectedRows: result.rowCount, changedRows: result.rowCount, rows: result.rows }, undefined];
}

// Builds the mysql2-style object for either the pool or one connection (release only matters for connections).
function wrapExecutor(executor: PgExecutor, release?: () => void): DatabaseConnection {
  return {
    query: (sql, params) => runQuery(executor, sql, params),
    execute: (sql, params) => runQuery(executor, sql, params),
    beginTransaction: () => executor.query("BEGIN"),
    commit: () => executor.query("COMMIT"),
    rollback: () => executor.query("ROLLBACK"),
    release: () => release && release(),
    end: () => release && release(),
  };
}

// getConnection/end/raw are attached right below, so the object is complete before anyone imports it.
const databasePool = wrapExecutor(rawPool) as unknown as DatabasePool;
databasePool.getConnection = async () => {
  enforceAppRuntimeRole();
  const client: PoolClient = await rawPool.connect();
  return wrapExecutor(client, () => client.release());
};
databasePool.end = () => rawPool.end();
// The unwrapped pg pool, for code that needs plain Postgres (no MySQL translation).
databasePool.raw = rawPool;

export = databasePool;
