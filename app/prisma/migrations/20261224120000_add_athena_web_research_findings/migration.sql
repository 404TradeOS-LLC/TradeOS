-- Athena web-research Slice S-B (approved design Dec 23, 2026): org-scoped
-- finding store + research usage read for the D4 sub-budget. Additive only:
-- one new table, one read-only function, no existing row touched. Dark:
-- ATHENA_WEB_RESEARCH_ENABLED and the per-org opt-in both default OFF, and
-- nothing routes to the research service yet (S-C UX, S-D eval/evidence).
--
-- D5: no shared cross-org cache v1. Findings are org-scoped under FORCE ROW
-- LEVEL SECURITY; one org's research never surfaces in another's context.
-- A finding is unverified reference data pending contractor confirmation
-- (AIE-003 D2 label enforced by CHECK, verbatim) — never a priced line or
-- customer-facing claim. Confirm/discard/review transitions are S-C; the
-- guard trigger below already pins every column except status/updated_at
-- so a status update can never rewrite the claim, citations, or scope.
-- Citations hold grounding-metadata redirect URIs with server-decided
-- tiers and bounded supported-segment excerpts — never mirrored page text.

CREATE TABLE IF NOT EXISTS public.athena_web_research_findings (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending_confirmation'
    CONSTRAINT athena_web_research_findings_status_check
    CHECK (status IN ('pending_confirmation', 'confirmed', 'discarded', 'in_review')),
  question_class text NOT NULL
    CONSTRAINT athena_web_research_findings_question_class_check
    CHECK (question_class IN ('install_spec', 'code_permit', 'product_compatibility', 'method')),
  query_text text NOT NULL
    CONSTRAINT athena_web_research_findings_query_check
    CHECK (char_length(query_text) BETWEEN 1 AND 300),
  claim_text text NOT NULL
    CONSTRAINT athena_web_research_findings_claim_check
    CHECK (char_length(claim_text) BETWEEN 1 AND 4000),
  label text NOT NULL
    CONSTRAINT athena_web_research_findings_label_check
    CHECK (label = 'unverified — reference data, confirm before quoting'),
  citations_json jsonb NOT NULL
    CONSTRAINT athena_web_research_findings_citations_check
    CHECK (jsonb_typeof(citations_json) = 'array' AND jsonb_array_length(citations_json) >= 1),
  retrieved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
    CONSTRAINT athena_web_research_findings_expiry_check
    CHECK (expires_at > retrieved_at),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athena_web_research_findings_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS athena_web_research_findings_org_status_idx
  ON public.athena_web_research_findings (org_id, status, retrieved_at DESC);
CREATE INDEX IF NOT EXISTS athena_web_research_findings_org_expiry_idx
  ON public.athena_web_research_findings (org_id, expires_at);

ALTER TABLE public.athena_web_research_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.athena_web_research_findings FORCE ROW LEVEL SECURITY;

-- Org members read their org's findings (owner review queue is S-C);
-- a foreign org, portal, and anon see nothing.
CREATE POLICY athena_web_research_findings_select_policy
  ON public.athena_web_research_findings
  FOR SELECT USING (org_id = (SELECT public.current_app_org_id()));
-- Insert binds org AND author to the session, like generation runs.
CREATE POLICY athena_web_research_findings_insert_policy
  ON public.athena_web_research_findings
  FOR INSERT WITH CHECK (
    org_id = (SELECT public.current_app_org_id())
    AND created_by_id = (SELECT public.current_app_user_id())
    AND (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  );
-- Status transitions only (guard trigger pins the rest), org-scoped.
CREATE POLICY athena_web_research_findings_update_policy
  ON public.athena_web_research_findings
  FOR UPDATE USING (
    org_id = (SELECT public.current_app_org_id())
    AND (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  )
  WITH CHECK (
    org_id = (SELECT public.current_app_org_id())
    AND (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  );
-- Author delete (delete-on-request); discard-as-status is the normal path.
CREATE POLICY athena_web_research_findings_delete_policy
  ON public.athena_web_research_findings
  FOR DELETE USING (
    org_id = (SELECT public.current_app_org_id())
    AND created_by_id = (SELECT public.current_app_user_id())
    AND (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  );
-- Portal sessions see nothing (repo restrictive-SELECT pattern,
-- 20261219060000): a portal session carries the customer org id, so the
-- org check alone would pass.
CREATE POLICY athena_web_research_findings_customer_portal_scope_policy
  ON public.athena_web_research_findings
  AS RESTRICTIVE FOR SELECT
  USING ((SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer');

REVOKE ALL ON public.athena_web_research_findings FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.athena_web_research_findings FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;

-- Immutability guard: only status/updated_at may change after insert, so a
-- confirm/discard update can never rewrite claim, citations, label, scope,
-- or expiry (FK/RLS alone cannot pin columns).
CREATE OR REPLACE FUNCTION public.athena_web_research_finding_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.question_class IS DISTINCT FROM OLD.question_class
     OR NEW.query_text IS DISTINCT FROM OLD.query_text
     OR NEW.claim_text IS DISTINCT FROM OLD.claim_text
     OR NEW.label IS DISTINCT FROM OLD.label
     OR NEW.citations_json IS DISTINCT FROM OLD.citations_json
     OR NEW.retrieved_at IS DISTINCT FROM OLD.retrieved_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'web research findings are immutable except status'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.athena_web_research_finding_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS athena_web_research_finding_guard_trigger
  ON public.athena_web_research_findings;
CREATE TRIGGER athena_web_research_finding_guard_trigger
  BEFORE UPDATE ON public.athena_web_research_findings
  FOR EACH ROW EXECUTE FUNCTION public.athena_web_research_finding_guard();

-- D4 usage read: research-attributed count + spend for the caller's own
-- session org today. Mirrors athena_org_daily_spend_usd (20261127050000):
-- generation-runs SELECT is actor-scoped, so a plain read would give every
-- non-admin a separate sub-budget. SECURITY DEFINER, read-only, STABLE,
-- pinned search_path; raises 42501 unless the requested org equals the
-- session org (fail closed, nothing cross-org). Research rows are the
-- generation-ledger rows the service writes with provenance kind
-- 'web_research'; failed attempts with chargeable/estimated usage count,
-- so a blocked or rejected grounding call still consumes D4 budget.
CREATE OR REPLACE FUNCTION public.athena_org_web_research_usage(
  p_org_id uuid,
  p_day_start timestamptz,
  p_day_end timestamptz
)
RETURNS TABLE (research_count bigint, research_spend_usd numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.current_app_org_id() IS NULL
     OR public.current_app_org_id() IS DISTINCT FROM p_org_id THEN
    RAISE EXCEPTION 'Athena web research usage lookup requires the caller''s own organization session'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY (
    SELECT COUNT(*)::bigint, COALESCE(SUM(estimated_usd), 0)
    FROM public.athena_generation_runs
    WHERE org_id = p_org_id
      AND status IN ('succeeded', 'failed')
      AND created_at >= p_day_start
      AND created_at < p_day_end
      AND provenance_json ->> 'kind' = 'web_research'
  );
END;
$function$;
