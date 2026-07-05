#!/bin/bash
# containedai postgres bootstrap. Runs once on first container start (the official
# postgres image executes /docker-entrypoint-initdb.d/*.sh and *.sql in
# lexical order, against the already-created $POSTGRES_DB as $POSTGRES_USER).
set -euo pipefail

: "${POSTGRES_DB:?must be set}"
: "${POSTGRES_USER:?must be set}"
: "${POSTGRES_RO_PASSWORD:?must be set}"

psql -v ON_ERROR_STOP=1 \
     --username "$POSTGRES_USER" \
     --dbname   "$POSTGRES_DB" <<-SQL
  -- Read-only role consumed by the spreadsheet-mcp server.
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'containedai_ro') THEN
      EXECUTE format('CREATE ROLE containedai_ro LOGIN PASSWORD %L', '${POSTGRES_RO_PASSWORD}');
    ELSE
      EXECUTE format('ALTER ROLE containedai_ro WITH LOGIN PASSWORD %L', '${POSTGRES_RO_PASSWORD}');
    END IF;
  END
  \$\$;

  CREATE EXTENSION IF NOT EXISTS pgcrypto;

  -- Spreadsheets table: one row per uploaded file.
  CREATE TABLE IF NOT EXISTS spreadsheets (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment      text        NOT NULL,
    filename        text        NOT NULL,
    sha256          text        NOT NULL,
    uploaded_at     timestamptz NOT NULL DEFAULT now(),
    download_path   text        NOT NULL,
    sheets          jsonb       NOT NULL,    -- { "Sheet1": [ {col: val, ...}, ... ], ... }
    profile         jsonb       NOT NULL,    -- deterministic schema/stats per sheet
    metadata        jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- LLM summary etc.
    CONSTRAINT spreadsheets_assignment_filename_uq UNIQUE (assignment, filename)
  );

  CREATE INDEX IF NOT EXISTS spreadsheets_sheets_gin   ON spreadsheets USING gin (sheets   jsonb_path_ops);
  CREATE INDEX IF NOT EXISTS spreadsheets_profile_gin  ON spreadsheets USING gin (profile  jsonb_path_ops);
  CREATE INDEX IF NOT EXISTS spreadsheets_metadata_gin ON spreadsheets USING gin (metadata jsonb_path_ops);
  CREATE INDEX IF NOT EXISTS spreadsheets_assignment   ON spreadsheets (assignment);

  -- Convenience view: one DB row per (file, sheet, row) — easier to filter than nested jsonb.
  CREATE OR REPLACE VIEW spreadsheet_rows AS
  SELECT
    s.id                          AS spreadsheet_id,
    s.assignment,
    s.filename,
    s.download_path,
    sheet.key                     AS sheet_name,
    (row_data.idx - 1)::int       AS row_index,
    row_data.value                AS row
  FROM spreadsheets s
  CROSS JOIN LATERAL jsonb_each(s.sheets)                          AS sheet(key, value)
  CROSS JOIN LATERAL jsonb_array_elements(sheet.value) WITH ORDINALITY AS row_data(value, idx);

  -- containedai_ro privileges: SELECT only.
  GRANT CONNECT ON DATABASE "${POSTGRES_DB}" TO containedai_ro;
  GRANT USAGE   ON SCHEMA public             TO containedai_ro;
  GRANT SELECT  ON ALL TABLES IN SCHEMA public TO containedai_ro;
  GRANT SELECT  ON spreadsheet_rows TO containedai_ro;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO containedai_ro;
SQL
