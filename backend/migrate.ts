// migrate.ts — `npm run migrate`. The ONLY code that may run DDL.
// Uses MIGRATION_DATABASE_URL (migration_admin, or the database owner on the
// very first bootstrap before migration_admin exists). NEVER uses DATABASE_URL,
// NEVER runs at `npm start`, and is NEVER packaged with credentials.
//
// Steps: 1. refuse app_runtime, 2. apply pending *.sql in db/migrations/ in
// filename order (tracked in schema_migrations), 3. run the TypeScript data
// migrations (RBAC seed, employee numbers, related documents).
import "dotenv/config";
import fs from "fs";
import path from "path";
import { Pool } from "pg";
import dns from "dns";

dns.setDefaultResultOrder("ipv4first");

import { runRbacMigration } from "./rbac/rbacMigration";
import { runEmployeeNumberMigration } from "./config/employeeNumberMigration";
import { runRelatedDocumentsMigration } from "./config/relatedDocumentsMigration";

function migrationUsername(connectionString: string): string | null {
  try {
    return decodeURIComponent(new URL(connectionString).username) || null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const migrationUrl = process.env.MIGRATION_DATABASE_URL;
  if (!migrationUrl || !migrationUrl.trim()) {
    console.error(
      "FATAL: MIGRATION_DATABASE_URL is not set. Example (shell only, never commit it):\n" +
        '  MIGRATION_DATABASE_URL="postgresql://migration_admin:<password>@<neon-host>/<db>?sslmode=require" npm run migrate'
    );
    process.exit(1);
  }

  const username = migrationUsername(migrationUrl);
  if (username === "app_runtime") {
    console.error(
      'FATAL: MIGRATION_DATABASE_URL uses "app_runtime", which has no DDL rights. ' +
        'Migrations must run as "migration_admin" (or the database owner on first bootstrap). Refusing.'
    );
    process.exit(1);
  }
  console.log(`Migrating as Postgres role "${username}".`);

  const pool = new Pool({ connectionString: migrationUrl, connectionTimeoutMillis: 20000 });
  try {
    await pool.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`
    );

    const dir = path.join(__dirname, "db", "migrations");
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const applied = new Set(
      (await pool.query("SELECT filename FROM schema_migrations")).rows.map((r) => r.filename as string)
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`- ${file}: already applied, skipping.`);
        continue;
      }
      console.log(`- ${file}: applying...`);
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      await pool.query(sql);
      await pool.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
      console.log(`- ${file}: done.`);
    }

    // TypeScript data migrations (idempotent; same ones npm start used to run).
    await runRbacMigration(pool);
    console.log("- rbacMigration: done.");
    await runEmployeeNumberMigration(pool);
    console.log("- employeeNumberMigration: done.");
    await runRelatedDocumentsMigration(pool).catch((error) => {
      console.log(`- relatedDocumentsMigration notice: ${(error as Error).message}`);
    });

    console.log("All migrations complete.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", (error as Error).message || error);
  process.exit(1);
});
