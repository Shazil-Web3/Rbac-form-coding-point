-- Renames the LMS record table and its index (b44_records -> lms_records).
-- Run this ONCE on the Postgres database together with deploying the code that uses /api/lms and lms_records.
-- Rows are kept as they are; only the names change. Safe to run twice (it checks first).
--
--   psql "$DATABASE_URL" -f db/migrations/2026-10-30-rename-b44-records-to-lms-records.sql
--
-- To undo: swap the names in the two statements below.

BEGIN;

ALTER TABLE IF EXISTS b44_records RENAME TO lms_records;
ALTER INDEX IF EXISTS b44_records_idx_b44_org_entity RENAME TO lms_records_idx_lms_org_entity;

COMMIT;
