// db:reset-dev — DEV ONLY. Drops everything in schema public and rebuilds from
// schema.pg.sql + db/migrations/*.sql + the TypeScript data migrations.
//
// Guards (all must pass, otherwise it exits without touching anything):
//   1. ALLOW_DEV_RESET=1 must be set in the environment (explicit opt-in).
//   2. NODE_ENV must NOT be "production".
//   3. MIGRATION_DATABASE_URL must be set (migration_admin); DATABASE_URL is never read.
//   4. The target database name must look like a dev database (contains dev, test
//      or local) — refuses anything else, including the live database.
//
// This is a CLI dev script only. There is no Clear DB button or API in the app.
import "dotenv/config";
import fs from "fs";
import path from "path";
import dns from "dns";
import { Pool } from "pg";

dns.setDefaultResultOrder("ipv4first");

function targetDbName(connectionString: string): string | null {
  try {
    return decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, "")) || null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  if (process.env.ALLOW_DEV_RESET !== "1") {
    console.error('FATAL: refusing dev reset without ALLOW_DEV_RESET=1 in the environment.');
    process.exit(1);
  }
  if (String(process.env.NODE_ENV || "").toLowerCase() === "production") {
    console.error("FATAL: db:reset-dev must never run with NODE_ENV=production.");
    process.exit(1);
  }
  const migrationUrl = process.env.MIGRATION_DATABASE_URL;
  if (!migrationUrl) {
    console.error("FATAL: MIGRATION_DATABASE_URL is not set.");
    process.exit(1);
  }
  const dbName = targetDbName(migrationUrl) || "";
  if (!/dev|test|local/i.test(dbName)) {
    console.error(
      `FATAL: refusing dev reset on database "${dbName || "(unknown)"}": ` +
        `the name must contain dev, test or local.`
    );
    process.exit(1);
  }

  console.log(`Resetting DEV database "${dbName}" (drop public schema, rebuild, migrate)...`);
  const pool = new Pool({ connectionString: migrationUrl, connectionTimeoutMillis: 20000 });
  try {
    await pool.query("DROP SCHEMA public CASCADE");
    await pool.query("CREATE SCHEMA public");
    await pool.query("GRANT ALL ON SCHEMA public TO migration_admin");
    const baseline = fs.readFileSync(path.join(__dirname, "schema.pg.sql"), "utf8");
    await pool.query(baseline);
    console.log("- schema.pg.sql baseline applied.");
    await pool.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
    );
    const dir = path.join(__dirname, "migrations");
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      console.log(`- migrations/${file}: applying...`);
      await pool.query(fs.readFileSync(path.join(dir, file), "utf8"));
      await pool.query("INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING", [file]);
    }
    const { runRbacMigration } = await import("../rbac/rbacMigration");
    const { runEmployeeNumberMigration } = await import("../config/employeeNumberMigration");
    const { runRelatedDocumentsMigration } = await import("../config/relatedDocumentsMigration");
    await runRbacMigration(pool);
    await runEmployeeNumberMigration(pool);
    await runRelatedDocumentsMigration(pool).catch((e) => console.log(`- relatedDocumentsMigration notice: ${(e as Error).message}`));
    console.log("DEV database reset complete.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("DEV reset failed:", (error as Error).message || error);
  process.exit(1);
});
