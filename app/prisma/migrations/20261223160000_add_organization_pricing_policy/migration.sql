-- S081: persisted organization pricing policy. Additive only.
--
-- Two new org-scoped tables (organization_pricing_policies immutable
-- versions, organization_pricing_policy_audit append-only audit) plus
-- nullable applied-policy snapshot columns on estimates. No existing row
-- is touched, no estimate/proposal/invoice is repriced, and the Dec 11
-- 2026 rule is preserved: fresh estimates still start at 0% markup and a
-- policy reaches a draft estimate only on explicit author apply.
--
-- Version model: status draft/active/superseded, monotonically increasing
-- version per org, at most one 'active' row per org (partial unique
-- index). Values are never edited in place (guard trigger below):
-- changing policy creates a new version; rollback copies a prior
-- version's values into a new version. A future-dated activation
-- supersedes the previous active row immediately (one-active invariant)
-- but does not displace it as the prompt suggestion until effective_from:
-- suggestion resolution runs over ever-activated rows (activated_at set,
-- not superseded before their effective_from) and picks the latest
-- effective_from not in the future, ties by version. activated_at /
-- superseded_at are therefore part of the resolution contract, not
-- decoration.
--
-- RLS posture: FORCE ROW LEVEL SECURITY on both tables, org from the
-- request session, portal denied (no policy matches portal_customer).
-- Owner/admin may read all versions and the audit and are the only
-- writers; dispatcher/estimator may read ever-activated versions only
-- (the prompt suggestion source, including the superseded fallback a
-- future-dated activation leaves in place); technician/viewer/foreign/
-- anon see nothing. The audit has no UPDATE/DELETE policy (append-only)
-- and its INSERT binds org + actor + role to the session. Referenced
-- policy rows (supersedes / rollback-of / audit from-to / estimate
-- applied-policy) are proven same-org by guard triggers because
-- PostgreSQL foreign-key checks bypass RLS.

CREATE TABLE IF NOT EXISTS public.organization_pricing_policies (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  version integer NOT NULL CONSTRAINT organization_pricing_policies_version_check
    CHECK (version >= 1),
  status text NOT NULL DEFAULT 'draft' CONSTRAINT organization_pricing_policies_status_check
    CHECK (status IN ('draft', 'active', 'superseded')),
  mode text NOT NULL CONSTRAINT organization_pricing_policies_mode_check
    CHECK (mode IN ('markup', 'targetMargin')),
  markup_pct numeric(5,2) CONSTRAINT organization_pricing_policies_markup_pct_check
    CHECK (markup_pct IS NULL OR markup_pct >= 0),
  target_margin_pct numeric(5,2) CONSTRAINT organization_pricing_policies_target_margin_pct_check
    CHECK (target_margin_pct IS NULL OR (target_margin_pct >= 0 AND target_margin_pct < 100)),
  overhead_pct numeric(5,2) NOT NULL DEFAULT 0 CONSTRAINT organization_pricing_policies_overhead_pct_check
    CHECK (overhead_pct >= 0),
  effective_from timestamptz NOT NULL DEFAULT now(),
  supersedes_id uuid REFERENCES public.organization_pricing_policies(id) ON DELETE RESTRICT,
  rollback_of_id uuid REFERENCES public.organization_pricing_policies(id) ON DELETE RESTRICT,
  created_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  activated_at timestamptz,
  superseded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_pricing_policies_pkey PRIMARY KEY (id),
  CONSTRAINT organization_pricing_policies_org_version_key UNIQUE (org_id, version),
  -- Exactly the mode's own percent is stored; the other stays NULL so a
  -- stale value can never be read as the suggestion for the wrong mode.
  CONSTRAINT organization_pricing_policies_mode_value_check CHECK (
    (mode = 'markup' AND markup_pct IS NOT NULL AND target_margin_pct IS NULL)
    OR (mode = 'targetMargin' AND target_margin_pct IS NOT NULL AND markup_pct IS NULL)
  ),
  CONSTRAINT organization_pricing_policies_activation_check CHECK (
    (status = 'draft' AND activated_at IS NULL AND superseded_at IS NULL)
    OR (status = 'active' AND activated_at IS NOT NULL AND superseded_at IS NULL)
    OR (status = 'superseded' AND activated_at IS NOT NULL AND superseded_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_pricing_policies_one_active_idx
  ON public.organization_pricing_policies (org_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS organization_pricing_policies_org_effective_idx
  ON public.organization_pricing_policies (org_id, effective_from DESC, version DESC);

CREATE TABLE IF NOT EXISTS public.organization_pricing_policy_audit (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  actor_role text NOT NULL CONSTRAINT organization_pricing_policy_audit_actor_role_check
    CHECK (actor_role IN ('owner', 'admin')),
  action text NOT NULL CONSTRAINT organization_pricing_policy_audit_action_check
    CHECK (action IN ('create', 'activate', 'supersede', 'rollback')),
  from_policy_id uuid REFERENCES public.organization_pricing_policies(id) ON DELETE RESTRICT,
  to_policy_id uuid REFERENCES public.organization_pricing_policies(id) ON DELETE RESTRICT,
  from_version integer CONSTRAINT organization_pricing_policy_audit_from_version_check
    CHECK (from_version IS NULL OR from_version >= 1),
  to_version integer CONSTRAINT organization_pricing_policy_audit_to_version_check
    CHECK (to_version IS NULL OR to_version >= 1),
  values_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_pricing_policy_audit_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS organization_pricing_policy_audit_org_created_idx
  ON public.organization_pricing_policy_audit (org_id, created_at DESC);

-- Applied-policy snapshot on the estimate: recorded only when the author
-- explicitly applies the active suggestion to a draft. Manual pricing
-- leaves every column NULL, exactly as today. Values are copied so a
-- later policy change never rewrites what an estimate was priced under.
ALTER TABLE public.estimates
  ADD COLUMN IF NOT EXISTS applied_pricing_policy_id uuid
    REFERENCES public.organization_pricing_policies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS applied_pricing_policy_version integer
    CONSTRAINT estimates_applied_pricing_policy_version_check
    CHECK (applied_pricing_policy_version IS NULL OR applied_pricing_policy_version >= 1),
  ADD COLUMN IF NOT EXISTS applied_pricing_mode text
    CONSTRAINT estimates_applied_pricing_mode_check
    CHECK (applied_pricing_mode IS NULL OR applied_pricing_mode IN ('markup', 'targetMargin')),
  ADD COLUMN IF NOT EXISTS applied_markup_pct numeric(5,2)
    CONSTRAINT estimates_applied_markup_pct_check
    CHECK (applied_markup_pct IS NULL OR applied_markup_pct >= 0),
  ADD COLUMN IF NOT EXISTS applied_target_margin_pct numeric(5,2)
    CONSTRAINT estimates_applied_target_margin_pct_check
    CHECK (applied_target_margin_pct IS NULL OR (applied_target_margin_pct >= 0 AND applied_target_margin_pct < 100)),
  ADD COLUMN IF NOT EXISTS applied_overhead_pct numeric(5,2)
    CONSTRAINT estimates_applied_overhead_pct_check
    CHECK (applied_overhead_pct IS NULL OR applied_overhead_pct >= 0),
  ADD COLUMN IF NOT EXISTS applied_pricing_policy_at timestamptz;

ALTER TABLE public.organization_pricing_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_pricing_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_pricing_policy_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_pricing_policy_audit FORCE ROW LEVEL SECURITY;

CREATE POLICY organization_pricing_policies_select_policy ON public.organization_pricing_policies
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (
    (SELECT public.current_app_role()) IN ('owner', 'admin')
    OR (
      (SELECT public.current_app_role()) IN ('dispatcher', 'estimator')
      AND activated_at IS NOT NULL
    )
  )
);
CREATE POLICY organization_pricing_policies_insert_policy ON public.organization_pricing_policies
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
  AND created_by_user_id = (SELECT public.current_app_user_id())
);
-- Status transitions only in practice: the guard trigger below rejects
-- any change to the version's values, identity, or effective date.
CREATE POLICY organization_pricing_policies_update_policy ON public.organization_pricing_policies
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
-- Deliberately no DELETE policy: policy history is append-only.

CREATE POLICY organization_pricing_policy_audit_select_policy ON public.organization_pricing_policy_audit
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
CREATE POLICY organization_pricing_policy_audit_insert_policy ON public.organization_pricing_policy_audit
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND actor_user_id = (SELECT public.current_app_user_id())
  AND actor_role = (SELECT public.current_app_role())
  AND actor_role IN ('owner', 'admin')
);
-- Deliberately no UPDATE/DELETE policy: the audit is append-only.

REVOKE ALL ON public.organization_pricing_policies FROM PUBLIC;
REVOKE ALL ON public.organization_pricing_policy_audit FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.organization_pricing_policies FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON public.organization_pricing_policy_audit FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;

-- Immutability + same-org reference guard. Status may move
-- draft -> active -> superseded (never backwards, never re-activated in
-- place: rollback is a new version); every value/identity column is
-- frozen at insert. Supersedes / rollback-of references must belong to
-- the same org (FK checks bypass RLS).
CREATE OR REPLACE FUNCTION public.organization_pricing_policy_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.organization_pricing_policies
      WHERE id = NEW.supersedes_id AND org_id = NEW.org_id
    ) THEN
      RAISE EXCEPTION 'supersedes_id must reference a pricing policy in the same organization'
        USING ERRCODE = '23503';
    END IF;
    IF NEW.rollback_of_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.organization_pricing_policies
      WHERE id = NEW.rollback_of_id AND org_id = NEW.org_id
    ) THEN
      RAISE EXCEPTION 'rollback_of_id must reference a pricing policy in the same organization'
        USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  -- supersedes_id is set on the draft -> active UPDATE, so the
  -- same-org check must run there too, not only on INSERT: an
  -- owner/admin-scoped connection must not link its activation to
  -- another organization's policy (the FK checks only the id).
  IF NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
     AND NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_pricing_policies
    WHERE id = NEW.supersedes_id AND org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'supersedes_id must reference a pricing policy in the same organization'
      USING ERRCODE = '23503';
  END IF;

  IF NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.mode IS DISTINCT FROM OLD.mode
     OR NEW.markup_pct IS DISTINCT FROM OLD.markup_pct
     OR NEW.target_margin_pct IS DISTINCT FROM OLD.target_margin_pct
     OR NEW.overhead_pct IS DISTINCT FROM OLD.overhead_pct
     OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
     -- supersedes_id is the one link set after insert: a draft created
     -- before its predecessor is known records it at activation
     -- (NULL -> value on draft -> active only; never rewritten after).
     OR (NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
         AND NOT (OLD.supersedes_id IS NULL AND OLD.status = 'draft' AND NEW.status = 'active'))
     OR NEW.rollback_of_id IS DISTINCT FROM OLD.rollback_of_id
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'pricing policy versions are immutable; create a new version instead'
      USING ERRCODE = '42501';
  END IF;
  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('draft', 'active'))
    OR (OLD.status = 'active' AND NEW.status IN ('active', 'superseded'))
    OR (OLD.status = 'superseded' AND NEW.status = 'superseded')
  ) THEN
    RAISE EXCEPTION 'invalid pricing policy status transition % -> %', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;
  IF OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at THEN
    RAISE EXCEPTION 'pricing policy activated_at is immutable' USING ERRCODE = '42501';
  END IF;
  IF OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at THEN
    RAISE EXCEPTION 'pricing policy superseded_at is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.organization_pricing_policy_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS organization_pricing_policy_guard_trigger
  ON public.organization_pricing_policies;
CREATE TRIGGER organization_pricing_policy_guard_trigger
  BEFORE INSERT OR UPDATE ON public.organization_pricing_policies
  FOR EACH ROW EXECUTE FUNCTION public.organization_pricing_policy_guard();

-- Audit references must belong to the audit row's org.
CREATE OR REPLACE FUNCTION public.organization_pricing_policy_audit_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.from_policy_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_pricing_policies
    WHERE id = NEW.from_policy_id AND org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'from_policy_id must reference a pricing policy in the same organization'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.to_policy_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_pricing_policies
    WHERE id = NEW.to_policy_id AND org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'to_policy_id must reference a pricing policy in the same organization'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.organization_pricing_policy_audit_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS organization_pricing_policy_audit_guard_trigger
  ON public.organization_pricing_policy_audit;
CREATE TRIGGER organization_pricing_policy_audit_guard_trigger
  BEFORE INSERT ON public.organization_pricing_policy_audit
  FOR EACH ROW EXECUTE FUNCTION public.organization_pricing_policy_audit_guard();

-- An estimate's applied-policy snapshot must reference a policy from the
-- estimate's own org (FK checks bypass RLS, so org_id alone on the
-- estimate cannot prove it).
CREATE OR REPLACE FUNCTION public.estimate_applied_pricing_policy_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.applied_pricing_policy_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_pricing_policies
    WHERE id = NEW.applied_pricing_policy_id AND org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'applied_pricing_policy_id must reference a pricing policy in the same organization'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.estimate_applied_pricing_policy_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS estimate_applied_pricing_policy_guard_trigger
  ON public.estimates;
CREATE TRIGGER estimate_applied_pricing_policy_guard_trigger
  BEFORE INSERT OR UPDATE OF applied_pricing_policy_id, org_id ON public.estimates
  FOR EACH ROW EXECUTE FUNCTION public.estimate_applied_pricing_policy_guard();
