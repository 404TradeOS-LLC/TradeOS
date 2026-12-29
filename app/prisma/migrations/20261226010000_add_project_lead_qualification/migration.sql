-- Lead qualification on the Project-backed lead (no separate Lead table):
-- contractor-recorded budget / timeline / source plus the server-stamped
-- qualified_at moment. Additive nullable columns only: legacy rows stay
-- NULL, no backfill, no new table, no index. Row-level security on
-- public.projects already covers the new columns (policies are row-scoped,
-- not column-scoped); the customer-portal project reads select an explicit
-- allowlist that excludes these internal fields. /ready guards all four
-- columns so a database behind this migration reports not_ready instead of
-- 500ing project reads (bare Prisma Project reads name every column).
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS budget_amount numeric(14,2);
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS timeline text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS source text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS qualified_at timestamptz;

-- A recorded budget is a non-negative amount; NULL means not recorded.
-- Guarded so a re-run against a database that already carries the
-- constraint does not fail the migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'projects_budget_amount_non_negative'
      AND conrelid = 'public.projects'::regclass
  ) THEN
    ALTER TABLE public.projects
      ADD CONSTRAINT projects_budget_amount_non_negative
      CHECK (budget_amount IS NULL OR budget_amount >= 0);
  END IF;
END $$;
