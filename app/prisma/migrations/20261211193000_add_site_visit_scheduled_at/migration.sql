-- A Site Visit can be scheduled before it is captured. scheduled_at is the
-- planned instant; arrival/departure remain capture details in details_json.
-- Nullable and additive: existing captured visits need no backfill, and the
-- existing forced-RLS project-parent policies cover the new column.
ALTER TABLE "site_visits" ADD COLUMN IF NOT EXISTS "scheduled_at" TIMESTAMPTZ(6);

-- captured_at is the persisted completion state: NULL while a visit is only
-- scheduled (including overdue), stamped when Finish Visit completes it.
-- Completion must never be inferred from the clock passing scheduled_at.
ALTER TABLE "site_visits" ADD COLUMN IF NOT EXISTS "captured_at" TIMESTAMPTZ(6);

-- Every row that predates scheduling was created as a capture.
UPDATE "site_visits" SET "captured_at" = "created_at" WHERE "captured_at" IS NULL;

CREATE INDEX IF NOT EXISTS "site_visits_project_id_scheduled_at_idx"
  ON "site_visits" ("project_id", "scheduled_at");
