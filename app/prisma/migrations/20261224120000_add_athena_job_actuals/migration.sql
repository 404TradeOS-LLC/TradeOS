-- Athena actuals learning (Q4) facts layer, dark behind
-- ATHENA_ACTUALS_LEARNING_ENABLED (default off; org default ON once
-- enabled per Billy override 2026-12-23, including existing beta
-- orgs, with notice + recorded acknowledgement + equal-weight
-- opt-out + forget control in the enablement release).
-- Additive only: one new table, no existing row touched.
--
-- One row per job whose actuals an owner/admin confirmed complete at
-- closeout. Derived data: deletable/rebuildable from source records,
-- never a source of truth for money. Profile aggregates live in
-- athena_memories via the governed athena-memory service (no parallel
-- store). No customer-identifying columns by design.
--
-- RLS posture: FORCE ROW LEVEL SECURITY, org from the request
-- session, owner/admin only (facts carry margins). Dispatcher,
-- technician, portal, foreign org, and anon see nothing —
-- there is deliberately no portal policy. DELETE is owner/admin
-- (S048 delete-on-request / "Forget my pricing history"; org deletion
-- cascades). A guard trigger proves job/estimate/proposal belong to
-- the same org (PostgreSQL foreign-key checks bypass RLS).

CREATE TABLE IF NOT EXISTS public.athena_job_actuals (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  estimate_id uuid REFERENCES public.estimates(id) ON DELETE SET NULL,
  proposal_id uuid REFERENCES public.proposals(id) ON DELETE SET NULL,
  closed_at timestamptz NOT NULL,
  actuals_complete boolean NOT NULL DEFAULT false,
  actuals_confirmed_by uuid,
  actuals_confirmed_at timestamptz,
  is_synthetic boolean NOT NULL DEFAULT false,
  estimated_cents bigint NOT NULL,
  actual_cents bigint NOT NULL,
  change_order_cents bigint NOT NULL DEFAULT 0,
  variance_by_type jsonb NOT NULL,
  effective_markup_pct numeric(6,2),
  overhead_pct numeric(5,2),
  profit_pct numeric(5,2),
  vendors jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_expense_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  computation_version integer NOT NULL DEFAULT 1
    CONSTRAINT athena_job_actuals_computation_version_check
    CHECK (computation_version >= 1),
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athena_job_actuals_pkey PRIMARY KEY (id),
  CONSTRAINT athena_job_actuals_org_job_key UNIQUE (org_id, job_id),
  -- A teachable fact must carry its confirmation provenance.
  CONSTRAINT athena_job_actuals_confirmation_check CHECK (
    actuals_complete = false
    OR (actuals_confirmed_by IS NOT NULL AND actuals_confirmed_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS athena_job_actuals_org_closed_idx
  ON public.athena_job_actuals (org_id, closed_at DESC);

ALTER TABLE public.athena_job_actuals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.athena_job_actuals FORCE ROW LEVEL SECURITY;

CREATE POLICY athena_job_actuals_select_policy ON public.athena_job_actuals
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
CREATE POLICY athena_job_actuals_insert_policy ON public.athena_job_actuals
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
CREATE POLICY athena_job_actuals_update_policy ON public.athena_job_actuals
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
-- Owner/admin delete is the S048 forget path.
CREATE POLICY athena_job_actuals_delete_policy ON public.athena_job_actuals
FOR DELETE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);

REVOKE ALL ON public.athena_job_actuals FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.athena_job_actuals FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;

-- Referenced job/estimate/proposal must belong to the fact's org.
-- Estimate org_id is legacy-nullable, so the estimate check goes
-- through its project; proposal likewise.
CREATE OR REPLACE FUNCTION public.athena_job_actuals_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.jobs
    WHERE id = NEW.job_id AND org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'athena job actual must reference a job in the same organization'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.estimate_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.estimates e
    JOIN public.projects p ON p.id = e.project_id
    WHERE e.id = NEW.estimate_id AND p.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'athena job actual must reference an estimate in the same organization'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.proposal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.proposals pr
    JOIN public.projects p ON p.id = pr.project_id
    WHERE pr.id = NEW.proposal_id AND p.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'athena job actual must reference a proposal in the same organization'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.athena_job_actuals_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS athena_job_actuals_guard_trigger
  ON public.athena_job_actuals;
CREATE TRIGGER athena_job_actuals_guard_trigger
  BEFORE INSERT OR UPDATE ON public.athena_job_actuals
  FOR EACH ROW EXECUTE FUNCTION public.athena_job_actuals_guard();

-- Learned pricing aggregates in athena_memories carry the same
-- margin-derived facts as athena_job_actuals: restrict SELECT of the
-- pricing.* profile kinds to owner/admin at the RLS boundary (the
-- athena-memory service enforces the same rule). Other org memory
-- kinds keep the existing org-readable posture.
DROP POLICY IF EXISTS athena_memories_select_policy ON public.athena_memories;
CREATE POLICY athena_memories_select_policy ON public.athena_memories
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (
    (scope IN ('user', 'conversation') AND subject_id = (SELECT public.current_app_user_id())::text)
    OR (
      scope = 'organization'
      AND subject_id = (SELECT public.current_app_org_id())::text
      AND (
        kind NOT IN ('pricing.markup_habit', 'pricing.supplier_habits')
        AND kind NOT LIKE 'pricing.variance.%'
        OR (SELECT public.current_app_role()) IN ('owner', 'admin')
      )
    )
  )
);
