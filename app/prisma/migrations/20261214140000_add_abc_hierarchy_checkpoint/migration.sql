-- Hierarchy-seed checkpoint for the ABC catalog importer (issue #735).
-- Mirrors checkpoint_page for the seed phase that runs before item page 1:
-- each committed hierarchy page advances hierarchy_checkpoint_page, so a
-- provider stall mid-seed (run 49282504286, hierarchy page 161/183)
-- resumes at the next seed page instead of re-seeding from page 1.
-- hierarchy_total_* pin the pagination-drift guard across attempts.
-- Additive only; existing run rows default to checkpoint 0 (a pre-change
-- run resumed after this migration re-seeds once, checkpointing as it goes).
ALTER TABLE "abc_catalog_sync_runs"
  ADD COLUMN IF NOT EXISTS "hierarchy_checkpoint_page" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "hierarchy_total_items" INTEGER,
  ADD COLUMN IF NOT EXISTS "hierarchy_total_pages" INTEGER,
  ADD COLUMN IF NOT EXISTS "hierarchy_paths_seen" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "hierarchy_added" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "hierarchy_updated" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "hierarchy_skipped" INTEGER NOT NULL DEFAULT 0;
