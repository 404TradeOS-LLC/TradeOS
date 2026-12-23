-- S077: retry and dead-letter operator controls. Additive only.
--
-- Two new org-scoped tables (background_job_runs run ledger,
-- operator_action_audit append-only audit), nullable resolution fields on
-- athena_event_dead_letters (single-flight guarded replay), an owner/admin
-- UPDATE policy for those resolution fields, and three narrow
-- tradeos_private SECURITY DEFINER functions for the email outbox:
-- redacted org-filtered list/get reads plus a make-due transition for
-- operator dispatch-now. No RLS policy is widened on email_outbox (it stays
-- INSERT-only for tenant sessions), no sealed payload / recipient / token
-- column is ever returned by the read functions, password-reset rows
-- (org_id NULL) are structurally excluded, and terminal email rows are
-- never made dispatchable again (make-due only touches 'pending' rows, so
-- the S074 payload-wipe / no-resend decision is preserved).
--
-- RLS posture: FORCE ROW LEVEL SECURITY on both new tables. Reads are
-- owner/admin of the row's org only (dispatcher/technician/foreign org see
-- nothing). operator_action_audit has no UPDATE/DELETE policy at all
-- (append-only); its INSERT policy binds org, actor user, and actor role to
-- the session, so an operator cannot forge another actor's audit row.
-- background_job_runs INSERT/UPDATE need only org match because cron runs
-- execute as the env-configured spec identity, whose membership role is not
-- guaranteed owner/admin; the operator API layer enforces owner/admin for
-- every human-triggered action and reads.

CREATE TABLE IF NOT EXISTS public.background_job_runs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  job_name text NOT NULL CONSTRAINT background_job_runs_job_name_check
    CHECK (job_name IN ('supplier-price-sync', 'davis-bacon-sync')),
  status text NOT NULL DEFAULT 'running' CONSTRAINT background_job_runs_status_check
    CHECK (status IN ('running', 'succeeded', 'retryable_failure', 'terminal_failure', 'skipped_unconfigured')),
  attempt integer NOT NULL DEFAULT 1 CONSTRAINT background_job_runs_attempt_check
    CHECK (attempt BETWEEN 1 AND 5),
  correlation_id text NOT NULL CONSTRAINT background_job_runs_correlation_id_check
    CHECK (char_length(correlation_id) BETWEEN 1 AND 128),
  failure_code text CONSTRAINT background_job_runs_failure_code_check
    CHECK (failure_code IS NULL OR failure_code ~ '^[a-z][a-z0-9_:-]{0,63}$'),
  counts_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  triggered_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  trigger_source text NOT NULL DEFAULT 'cron' CONSTRAINT background_job_runs_trigger_source_check
    CHECK (trigger_source IN ('cron', 'operator')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT background_job_runs_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS background_job_runs_org_started_idx
  ON public.background_job_runs (org_id, started_at DESC);
CREATE INDEX IF NOT EXISTS background_job_runs_org_job_started_idx
  ON public.background_job_runs (org_id, job_name, started_at DESC);

ALTER TABLE public.background_job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.background_job_runs FORCE ROW LEVEL SECURITY;

CREATE POLICY background_job_runs_select_policy ON public.background_job_runs
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
CREATE POLICY background_job_runs_insert_policy ON public.background_job_runs
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
);
CREATE POLICY background_job_runs_update_policy ON public.background_job_runs
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
);

CREATE TABLE IF NOT EXISTS public.operator_action_audit (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  actor_role text NOT NULL CONSTRAINT operator_action_audit_actor_role_check
    CHECK (actor_role IN ('owner', 'admin')),
  seam text NOT NULL CONSTRAINT operator_action_audit_seam_check
    CHECK (seam IN ('email_outbox', 'athena_events', 'supplier_sync')),
  action text NOT NULL CONSTRAINT operator_action_audit_action_check
    CHECK (action IN ('inspect', 'dispatch_now', 'replay', 'mark_reviewed', 'rerun')),
  target_id text NOT NULL CONSTRAINT operator_action_audit_target_id_check
    CHECK (char_length(target_id) BETWEEN 1 AND 256),
  before_status text CONSTRAINT operator_action_audit_before_status_check
    CHECK (before_status IS NULL OR before_status ~ '^[a-z][a-z0-9_]{0,63}$'),
  after_status text CONSTRAINT operator_action_audit_after_status_check
    CHECK (after_status IS NULL OR after_status ~ '^[a-z][a-z0-9_]{0,63}$'),
  outcome text NOT NULL CONSTRAINT operator_action_audit_outcome_check
    CHECK (outcome IN ('succeeded', 'refused', 'failed', 'skipped')),
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operator_action_audit_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS operator_action_audit_org_created_idx
  ON public.operator_action_audit (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS operator_action_audit_target_idx
  ON public.operator_action_audit (org_id, seam, action, target_id, created_at DESC);

ALTER TABLE public.operator_action_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_action_audit FORCE ROW LEVEL SECURITY;

CREATE POLICY operator_action_audit_select_policy ON public.operator_action_audit
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);
-- Append-only: INSERT binds org + actor + role to the authenticated
-- session; there is deliberately no UPDATE or DELETE policy.
CREATE POLICY operator_action_audit_insert_policy ON public.operator_action_audit
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND actor_user_id = (SELECT public.current_app_user_id())
  AND actor_role = (SELECT public.current_app_role())
  AND actor_role IN ('owner', 'admin')
);

REVOKE ALL ON public.background_job_runs FROM PUBLIC;
REVOKE ALL ON public.operator_action_audit FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public.background_job_runs FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON public.operator_action_audit FROM %I', role_name);
    END IF;
  END LOOP;
END;
$roles$;

-- Athena dead-letter resolution: single-flight guarded replay claims the
-- dead letter by setting resolution='replayed' + replay_delivery_id in the
-- same transaction that creates the replay delivery; a second replay sees
-- resolved_at already set and is refused. 'dismissed' is reserved for a
-- future operator disposition and is not written by S077 v1.
ALTER TABLE public.athena_event_dead_letters
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolution text
    CONSTRAINT athena_event_dead_letters_resolution_check
    CHECK (resolution IS NULL OR resolution IN ('replayed', 'dismissed')),
  ADD COLUMN IF NOT EXISTS replay_delivery_id uuid
    REFERENCES public.athena_event_deliveries(id) ON DELETE SET NULL;

-- Resolution writes are owner/admin of the dead letter's org only. The
-- existing SELECT/INSERT policies are unchanged.
CREATE POLICY athena_event_dead_letters_update_policy ON public.athena_event_dead_letters
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner', 'admin')
);

CREATE SCHEMA IF NOT EXISTS tradeos_private;
REVOKE ALL ON SCHEMA tradeos_private FROM PUBLIC;

-- Redacted operator list read for org-scoped email rows (invite/portal
-- only). The org filter lives inside the function; the column list never
-- includes sealed_payload, recipient_digest, dedupe/provider keys, or any
-- token material. Password-reset rows have org_id NULL and can never match.
CREATE OR REPLACE FUNCTION tradeos_private.list_email_outbox_for_operator(
  p_org_id uuid,
  p_status text,
  p_limit integer,
  p_offset integer
) RETURNS TABLE (
  id uuid,
  kind text,
  status text,
  attempts integer,
  next_attempt_at timestamptz,
  first_attempt_at timestamptz,
  last_failure_code text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_org_id IS NULL
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 200
     OR p_offset IS NULL OR p_offset < 0 OR p_offset > 100000
     OR (p_status IS NOT NULL AND p_status NOT IN ('pending', 'sending', 'sent', 'dead_letter')) THEN
    RAISE EXCEPTION 'Invalid email outbox operator list arguments' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT outbox.id, outbox.kind, outbox.status, outbox.attempts,
         outbox.next_attempt_at, outbox.first_attempt_at,
         outbox.last_failure_code, outbox.provider_message_id,
         outbox.sent_at, outbox.created_at, outbox.updated_at
  FROM public.email_outbox AS outbox
  WHERE outbox.org_id = p_org_id
    AND outbox.kind IN ('team_invite', 'customer_portal_access')
    AND (p_status IS NULL OR outbox.status = p_status)
  ORDER BY outbox.created_at DESC, outbox.id DESC
  LIMIT p_limit OFFSET p_offset;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.list_email_outbox_for_operator(uuid, text, integer, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION tradeos_private.get_email_outbox_for_operator(
  p_org_id uuid,
  p_id uuid
) RETURNS TABLE (
  id uuid,
  kind text,
  status text,
  attempts integer,
  next_attempt_at timestamptz,
  first_attempt_at timestamptz,
  last_failure_code text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_org_id IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox operator get arguments' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT outbox.id, outbox.kind, outbox.status, outbox.attempts,
         outbox.next_attempt_at, outbox.first_attempt_at,
         outbox.last_failure_code, outbox.provider_message_id,
         outbox.sent_at, outbox.created_at, outbox.updated_at
  FROM public.email_outbox AS outbox
  WHERE outbox.id = p_id
    AND outbox.org_id = p_org_id
    AND outbox.kind IN ('team_invite', 'customer_portal_access');
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.get_email_outbox_for_operator(uuid, uuid) FROM PUBLIC;

-- Operator dispatch-now: make a pending org row due immediately so the
-- existing targeted claim seam (claim_email_outbox onlyId) can claim it
-- under the same claim/idempotency guards. Terminal rows (sent/dead_letter)
-- and in-flight rows (sending) are never touched: returns false, so a
-- terminal row can never be resent through this path. Attempts are not
-- reset and the provider Idempotency-Key is unchanged.
CREATE OR REPLACE FUNCTION tradeos_private.make_email_outbox_due_for_operator(
  p_org_id uuid,
  p_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF p_org_id IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'Invalid email outbox operator make-due arguments' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_outbox
  SET next_attempt_at = now(),
      updated_at = now()
  WHERE id = p_id
    AND org_id = p_org_id
    AND kind IN ('team_invite', 'customer_portal_access')
    AND status = 'pending'
    AND attempts < 5;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;
REVOKE ALL ON FUNCTION tradeos_private.make_email_outbox_due_for_operator(uuid, uuid) FROM PUBLIC;
