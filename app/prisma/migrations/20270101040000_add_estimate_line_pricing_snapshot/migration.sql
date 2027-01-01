-- DATA-1 (Jan 1, 2027 audit): historical pricing provenance on
-- catalog-backed estimate lines (price date + D1/D2 freshness label
-- behind the saved unit_cost). Additive nullable JSON; existing rows
-- read as no snapshot. No backfill: re-deriving today would misstate
-- the price evidence that produced a historical line.
-- Apply staging first under standing governance; production only with
-- Billy's production-environment approval.
ALTER TABLE public.estimate_line_items
  ADD COLUMN IF NOT EXISTS pricing_snapshot_json jsonb;
