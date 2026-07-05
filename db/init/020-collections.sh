#!/bin/bash
# Collections schema — runs after 010-bootstrap.sh
set -euo pipefail

: "${POSTGRES_DB:?must be set}"
: "${POSTGRES_USER:?must be set}"

psql -v ON_ERROR_STOP=1 \
     --username "$POSTGRES_USER" \
     --dbname   "$POSTGRES_DB" <<-SQL

  -- ── Collections ──────────────────────────────────────────────────────────────
  -- A collection is the primary organising unit in the admin.
  -- type = 'pdf'          → backed by an OWUI Knowledge collection (owui_id)
  -- type = 'spreadsheet'  → backed by data/spreadsheets/<slug>/ + Postgres rows
  -- type = 'research'     → backed by data/research/<slug>/ + Quartz site

  CREATE TABLE IF NOT EXISTS collections (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    name         text        NOT NULL,
    slug         text        NOT NULL,
    description  text,
    type         text        NOT NULL CHECK (type IN ('pdf', 'spreadsheet', 'research')),
    owui_id      text,                         -- PDF type: OWUI Knowledge collection id
    created_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz,
    CONSTRAINT collections_slug_active UNIQUE (slug)
  );

  CREATE INDEX IF NOT EXISTS collections_type_idx ON collections (type);
  CREATE INDEX IF NOT EXISTS collections_active_idx ON collections (id) WHERE deleted_at IS NULL;

  -- ── Research collection metadata ──────────────────────────────────────────────
  -- Satellite row for research-specific state (Quartz container lifecycle).

  CREATE TABLE IF NOT EXISTS research_meta (
    collection_id   uuid        PRIMARY KEY REFERENCES collections(id) ON DELETE CASCADE,
    quartz_url      text,
    container_name  text,
    container_state text        NOT NULL DEFAULT 'pending'
                                CHECK (container_state IN ('pending','running','failed','stopping','stopped')),
    starter_applied boolean     NOT NULL DEFAULT false,
    last_built_at   timestamptz,
    last_error      text
  );

  -- ── Audit log ─────────────────────────────────────────────────────────────────
  -- General-purpose admin activity log.

  CREATE TABLE IF NOT EXISTS audit_log (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    action      text        NOT NULL,
    user_id     text,
    details     jsonb       NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now()
  );

  CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log (created_at DESC);

  -- Grant read access to the read-only role
  GRANT SELECT ON collections    TO containedai_ro;
  GRANT SELECT ON research_meta  TO containedai_ro;
  GRANT SELECT ON audit_log      TO containedai_ro;

SQL
