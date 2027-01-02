-- Internal Crew Plan (Billy, Jan 1 2027): contractor-edited helper
-- allocation/schedule on the estimate. Internal only, additive nullable.
-- Dark behind ESTIMATE_CREW_PLAN_ENABLED (default OFF).
ALTER TABLE "estimates" ADD COLUMN "crew_plan_json" JSONB;
