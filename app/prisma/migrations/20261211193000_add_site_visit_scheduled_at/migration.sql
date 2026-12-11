-- A Site Visit can be scheduled before it is captured. scheduled_at is the
-- planned instant; arrival/departure remain capture details in details_json.
-- Nullable and additive: existing captured visits need no backfill, and the
-- existing forced-RLS project-parent policies cover the new column.
ALTER TABLE "site_visits" ADD COLUMN IF NOT EXISTS "scheduled_at" TIMESTAMPTZ(6);

CREATE INDEX IF NOT EXISTS "site_visits_project_id_scheduled_at_idx"
  ON "site_visits" ("project_id", "scheduled_at");
