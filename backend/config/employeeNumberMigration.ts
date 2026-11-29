/**
 * Employee number migration (client task: "E" + 9 digits per user, never changes).
 *
 * - `users.employee_number` (e.g. E000000001) is unique and is handed out by a database sequence, so every
 *   new user gets the next number automatically from the column default (no insert code has to remember it).
 * - Existing users without a number get one here, oldest user first.
 * - No update route writes this column, so editing a name or email never changes it.
 *
 * It also adds `audittrail.user_role`, the role the user had at the time of the action (Audit Trail identity).
 *
 * Idempotent: safe to run on every server start.
 */
import type { Pool } from "pg";

export async function runEmployeeNumberMigration(pool: Pool): Promise<void> {
  await pool.query("CREATE SEQUENCE IF NOT EXISTS employee_number_seq START 1");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_number VARCHAR(10)");
  // Give every existing user a number, in the order they were created. The loop keeps that order.
  await pool.query(`
    DO $$
    DECLARE r RECORD;
    BEGIN
      FOR r IN SELECT id FROM users WHERE employee_number IS NULL ORDER BY id LOOP
        UPDATE users
           SET employee_number = 'E' || lpad(nextval('employee_number_seq')::text, 9, '0')
         WHERE id = r.id;
      END LOOP;
    END $$;
  `);
  // New users get the next number automatically.
  await pool.query(
    "ALTER TABLE users ALTER COLUMN employee_number SET DEFAULT ('E' || lpad(nextval('employee_number_seq')::text, 9, '0'))"
  );
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_employee_number_uq ON users (employee_number)");
  // Audit Trail: the role the user had when the action happened (roles can change later).
  await pool.query("ALTER TABLE audittrail ADD COLUMN IF NOT EXISTS user_role VARCHAR(100)");
}
