-- Layerbase staging: hierarchy-seed checkpoint columns (issue #735).
-- The persistent Layerbase database is bootstrapped by
-- abc-layerbase-staging-bootstrap.sql, not by Prisma migrations, so the
-- columns added by migration 20261214140000_add_abc_hierarchy_checkpoint
-- must be applied here by an approved operator session BEFORE the next
-- abc-layerbase-staging-import.yml dispatch. The workflow preflight fails
-- closed while these columns are missing. Idempotent; safe to re-run.
-- Run as the table owner (tradeos_abc_catalog_owner) against database
-- tradeos_abc_catalog_staging only. Grants are table-level and already
-- cover the new columns; RLS policies are unchanged.
BEGIN;
ALTER TABLE public.abc_catalog_sync_runs
  ADD COLUMN IF NOT EXISTS hierarchy_checkpoint_page integer NOT NULL DEFAULT 0
    CHECK (hierarchy_checkpoint_page >= 0),
  ADD COLUMN IF NOT EXISTS hierarchy_total_items integer
    CHECK (hierarchy_total_items IS NULL OR hierarchy_total_items >= 0),
  ADD COLUMN IF NOT EXISTS hierarchy_total_pages integer
    CHECK (hierarchy_total_pages IS NULL OR hierarchy_total_pages >= 0),
  ADD COLUMN IF NOT EXISTS hierarchy_paths_seen integer NOT NULL DEFAULT 0
    CHECK (hierarchy_paths_seen >= 0),
  ADD COLUMN IF NOT EXISTS hierarchy_added integer NOT NULL DEFAULT 0
    CHECK (hierarchy_added >= 0),
  ADD COLUMN IF NOT EXISTS hierarchy_updated integer NOT NULL DEFAULT 0
    CHECK (hierarchy_updated >= 0),
  ADD COLUMN IF NOT EXISTS hierarchy_skipped integer NOT NULL DEFAULT 0
    CHECK (hierarchy_skipped >= 0);
COMMIT;
