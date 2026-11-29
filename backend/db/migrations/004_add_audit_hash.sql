-- 004_add_audit_hash.sql — hash-chain columns for `audittrail` (backend-only, no display change).
--
-- Adds prev_hash / current_hash. No backfill: rows written before this migration
-- keep NULL / NULL. The app logger (auditEventLogger.ts) fills both columns on
-- every new insert. No UPDATE / DELETE of audit rows, no trigger, no RLS.

ALTER TABLE audittrail ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audittrail ADD COLUMN IF NOT EXISTS current_hash TEXT;
