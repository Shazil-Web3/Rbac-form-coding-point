-- 003_audit_snapshots.sql — Issue #1 + #2: ONE audit table with snapshot columns.
--
-- Table choice: KEEP `audittrail` (no rename). It is already the only audit table;
-- renaming would churn 40+ code references, the 002 grants, and every audit reader
-- for zero audit benefit. After this file, `audittrail` is STILL the one audit table.
--
-- Snapshot rule (issue #2): every audit row freezes actor + record values AT ACTION
-- TIME. Later changes to users/documents/templates must NOT rewrite history. The app
-- logger (auditEventLogger.ts) fills these columns on every new insert; this file
-- backfills old rows with the best values available. NOTHING is deleted.
--
-- Backfill fills (old rows only; new rows are written complete by the logger):
--   timestamp_utc            <- date_trunc('minute', created_at). No seconds, server time.
--   actor_user_id            <- user_id (same person).
--   actor_full_name_snapshot <- user_name; where NULL, rebuilt from users.first/last_name.
--   actor_email_snapshot     <- user_email; where NULL, rebuilt from users.email.
--   actor_emp_id_snapshot    <- users.employee_number (NULL where the user is gone
--                               or never had one — old rows predate employee numbers).
--   action                   <- action_type (same value, new canonical column).
--   before_status/after_status <- parsed from details JSON (oldStatus/newStatus/status)
--                               for DOCUMENT_STATUS_CHANGED rows; NULL elsewhere (old
--                               details did not record title before/after values).
--   before_value/after_value <- NULL for all old rows (old details never stored an
--                               explicit title Old->New pair; title history stays in details).
--   record_type              <- 'Document' where resource_type='document',
--                               'Template' where resource_type='template', else NULL.
--   record_id                <- resource_id (falling back to document_id) for Document/
--                               Template rows, else NULL.
--   record_title_snapshot    <- documents.title / templates.name at MIGRATE time for old
--                               rows (approximation — the row's own details JSON still holds
--                               the title captured at action time where the route logged it).
--   record_version_snapshot  <- documents.version / templates.version at MIGRATE time
--                               (same approximation as title).
--
-- No trigger, no RLS, no hash-chain, no verification in this file (later issues).

BEGIN;

ALTER TABLE audittrail
  ADD COLUMN IF NOT EXISTS timestamp_utc TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS actor_user_id INTEGER,
  ADD COLUMN IF NOT EXISTS actor_full_name_snapshot TEXT,
  ADD COLUMN IF NOT EXISTS actor_email_snapshot VARCHAR(255),
  ADD COLUMN IF NOT EXISTS actor_emp_id_snapshot VARCHAR(10),
  ADD COLUMN IF NOT EXISTS action VARCHAR(100),
  ADD COLUMN IF NOT EXISTS before_status VARCHAR(100),
  ADD COLUMN IF NOT EXISTS after_status VARCHAR(100),
  ADD COLUMN IF NOT EXISTS before_value TEXT,
  ADD COLUMN IF NOT EXISTS after_value TEXT,
  ADD COLUMN IF NOT EXISTS record_type VARCHAR(20),
  ADD COLUMN IF NOT EXISTS record_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS record_title_snapshot TEXT,
  ADD COLUMN IF NOT EXISTS record_version_snapshot VARCHAR(50);

-- Server-time minute precision for every row, old and new.
ALTER TABLE audittrail
  ALTER COLUMN timestamp_utc SET DEFAULT date_trunc('minute', (now() AT TIME ZONE 'utc'));
UPDATE audittrail SET timestamp_utc = date_trunc('minute', created_at) WHERE timestamp_utc IS NULL;

-- Actor snapshots: copy what the row already has, rebuild the rest from users.
UPDATE audittrail SET actor_user_id = user_id WHERE actor_user_id IS NULL AND user_id IS NOT NULL;
UPDATE audittrail SET actor_full_name_snapshot = user_name WHERE actor_full_name_snapshot IS NULL AND user_name IS NOT NULL;
UPDATE audittrail SET actor_email_snapshot = user_email WHERE actor_email_snapshot IS NULL AND user_email IS NOT NULL;
UPDATE audittrail AS a SET
  actor_full_name_snapshot = NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''),
  actor_email_snapshot = u.email
  FROM users AS u
  WHERE a.user_id = u.id
    AND (a.actor_full_name_snapshot IS NULL OR a.actor_email_snapshot IS NULL);
UPDATE audittrail AS a SET actor_emp_id_snapshot = u.employee_number
  FROM users AS u
  WHERE a.user_id = u.id AND a.actor_emp_id_snapshot IS NULL;

-- Canonical action mirrors action_type.
UPDATE audittrail SET action = action_type WHERE action IS NULL;

-- Status transitions: recover Old -> New from the details JSON the routes logged.
UPDATE audittrail SET
  before_status = CASE WHEN details IS JSON THEN (details::jsonb ->> 'oldStatus') END,
  after_status = CASE WHEN details IS JSON THEN COALESCE(details::jsonb ->> 'newStatus', details::jsonb ->> 'status') END
  WHERE action_type = 'DOCUMENT_STATUS_CHANGED' AND (before_status IS NULL AND after_status IS NULL);

-- Record identity: Document / Template rows point at the row they describe.
UPDATE audittrail SET record_type = 'Document', record_id = COALESCE(resource_id, document_id)
  WHERE record_type IS NULL AND resource_type = 'document' AND COALESCE(resource_id, document_id) IS NOT NULL;
UPDATE audittrail SET record_type = 'Template', record_id = resource_id
  WHERE record_type IS NULL AND resource_type = 'template' AND resource_id IS NOT NULL;

-- Record snapshots for old rows (migrate-time approximation; see header).
UPDATE audittrail AS a SET
  record_title_snapshot = d.title,
  record_version_snapshot = d.version::text
  FROM documents AS d
  WHERE a.record_type = 'Document' AND a.record_id = d.document_id
    AND (a.record_title_snapshot IS NULL OR a.record_version_snapshot IS NULL);
UPDATE audittrail AS a SET
  record_title_snapshot = t.name,
  record_version_snapshot = t.version::text
  FROM templates AS t
  WHERE a.record_type = 'Template' AND a.record_id = t.id
    AND (a.record_title_snapshot IS NULL OR a.record_version_snapshot IS NULL);

-- before_value / after_value stay NULL for old rows (never recorded before 003).

CREATE INDEX IF NOT EXISTS audittrail_idx_audit_timestamp ON audittrail (organization_id, timestamp_utc);
CREATE INDEX IF NOT EXISTS audittrail_idx_audit_record ON audittrail (record_type, record_id);

COMMIT;
