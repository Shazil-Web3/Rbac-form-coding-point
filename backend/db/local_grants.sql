-- Permissions for the application role (not part of the client's zip; written for the local test database).
-- Run as migration_admin (the owner of the tables) after `npm run migrate`.
GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;
-- Audit rows are append only.
REVOKE UPDATE, DELETE, TRUNCATE ON audittrail FROM app_runtime;
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM app_runtime;
