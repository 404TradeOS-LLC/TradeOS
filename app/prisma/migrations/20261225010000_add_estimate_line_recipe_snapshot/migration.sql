-- #518: historical recipe/version/mapping snapshot on assembly-backed
-- estimate lines. Additive nullable JSON; existing rows read as no
-- snapshot. No backfill: a snapshot re-derived today would misstate
-- the mapping that produced a historical line's unit_cost.
ALTER TABLE "estimate_line_items" ADD COLUMN "recipe_snapshot_json" JSONB;
