// Standalone runner: `npm run migrate` is the supported path (it also applies the
// SQL files in db/migrations/). This script only re-runs the RBAC seed using the
// MIGRATION_DATABASE_URL (migration_admin) — never the app's DATABASE_URL.
import "dotenv/config";
import { Pool } from "pg";
import { runRbacMigration } from "./rbacMigration";

(async () => {
  const migrationUrl = process.env.MIGRATION_DATABASE_URL;
  if (!migrationUrl) {
    console.error('FATAL: MIGRATION_DATABASE_URL is not set. Use `npm run migrate`.');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: migrationUrl });
  try {
    await runRbacMigration(pool);
    for (const table of ["roles", "permissions", "role_permissions", "user_roles", "rbac_default_permissions", "rbac_matrix_saves"]) {
      const { rows } = await pool.query(`SELECT COUNT(*) AS n FROM "${table}"`);
      console.log(`${table}: ${rows[0].n} row(s)`);
    }
  } catch (error) {
    console.error("RBAC migration failed:", error);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();
