-- Lane D (dark, 2026-12-31): S089 quantity/rate + approved change-order
-- attribution on job_expenses; S092 beta tenant lifecycle events; S093
-- in-product feedback/support triage. Additive only. Nothing enables:
-- JOB_ACTUALS_DETAIL_ENABLED / FINANCIAL_ACTUALS_ENABLED /
-- BETA_TENANT_LIFECYCLE_ENABLED / SUPPORT_FEEDBACK_ENABLED stay OFF and
-- production-fenced in code. Apply staging first; production only with
-- Billy's production-environment approval. No sends/payments/secrets.
-- RLS forced on new tables; staff org-scoped only, portal excluded,
-- no DELETE policy (events/queue are the audit trail), no anon grants.

ALTER TABLE public.job_expenses ADD COLUMN IF NOT EXISTS quantity numeric(14,4);
ALTER TABLE public.job_expenses ADD COLUMN IF NOT EXISTS unit_rate_cents integer;
ALTER TABLE public.job_expenses ADD COLUMN IF NOT EXISTS unit text NOT NULL DEFAULT '';
ALTER TABLE public.job_expenses ADD COLUMN IF NOT EXISTS change_order_id uuid;
ALTER TABLE public.job_expenses
  ADD CONSTRAINT job_expenses_change_order_id_fkey
  FOREIGN KEY (change_order_id) REFERENCES public.change_orders(id) ON DELETE SET NULL;
ALTER TABLE public.job_expenses ADD CONSTRAINT job_expenses_quantity_rate_check CHECK (
  (quantity IS NULL AND unit_rate_cents IS NULL AND unit = '')
  OR (quantity IS NOT NULL AND quantity > 0 AND unit_rate_cents IS NOT NULL
      AND unit_rate_cents >= 0 AND char_length(btrim(unit)) BETWEEN 1 AND 32)
) NOT VALID;
CREATE INDEX IF NOT EXISTS job_expenses_change_order_idx
  ON public.job_expenses (change_order_id) WHERE change_order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.beta_tenant_lifecycle_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  step text NOT NULL CONSTRAINT beta_tenant_lifecycle_step_check CHECK (step IN
    ('provision','invite','training','health_check','suspension','reactivation','export','offboarding')),
  status text NOT NULL CONSTRAINT beta_tenant_lifecycle_status_check CHECK (status IN ('completed','blocked','skipped')),
  note text NOT NULL DEFAULT '' CONSTRAINT beta_tenant_lifecycle_note_check CHECK (char_length(note) <= 1000),
  detail_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT beta_tenant_lifecycle_events_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS beta_tenant_lifecycle_org_created_idx
  ON public.beta_tenant_lifecycle_events (org_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS beta_tenant_lifecycle_one_provision_idx
  ON public.beta_tenant_lifecycle_events (org_id)
  WHERE step = 'provision' AND status = 'completed';
ALTER TABLE public.beta_tenant_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.beta_tenant_lifecycle_events FORCE ROW LEVEL SECURITY;
CREATE POLICY beta_tenant_lifecycle_select_policy ON public.beta_tenant_lifecycle_events
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner','admin')
);
CREATE POLICY beta_tenant_lifecycle_insert_policy ON public.beta_tenant_lifecycle_events
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND actor_user_id = (SELECT public.current_app_user_id())
  AND (SELECT public.current_app_role()) IN ('owner','admin')
);

CREATE TABLE IF NOT EXISTS public.support_feedback_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reporter_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  severity text NOT NULL CONSTRAINT support_feedback_severity_check CHECK (severity IN ('P0','P1','P2','P3')),
  category text NOT NULL CONSTRAINT support_feedback_category_check CHECK (category IN ('bug','usability','data','performance','other')),
  workflow_location text NOT NULL CONSTRAINT support_feedback_location_check
    CHECK (char_length(btrim(workflow_location)) BETWEEN 1 AND 200 AND workflow_location !~ '[?#]'),
  message text NOT NULL CONSTRAINT support_feedback_message_check
    CHECK (char_length(btrim(message)) BETWEEN 1 AND 4000),
  diagnostics_consent boolean NOT NULL DEFAULT false,
  diagnostics_json jsonb,
  status text NOT NULL DEFAULT 'open' CONSTRAINT support_feedback_status_check
    CHECK (status IN ('open','triaged','in_progress','resolved','wont_fix')),
  owner_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolution text NOT NULL DEFAULT '' CONSTRAINT support_feedback_resolution_check CHECK (char_length(resolution) <= 2000),
  escalation_due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_feedback_items_pkey PRIMARY KEY (id),
  CONSTRAINT support_feedback_diagnostics_consent_check CHECK (diagnostics_consent OR diagnostics_json IS NULL)
);
CREATE INDEX IF NOT EXISTS support_feedback_org_status_created_idx
  ON public.support_feedback_items (org_id, status, created_at DESC);
ALTER TABLE public.support_feedback_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_feedback_items FORCE ROW LEVEL SECURITY;
CREATE POLICY support_feedback_select_policy ON public.support_feedback_items
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND ((SELECT public.current_app_role()) IN ('owner','admin')
       OR reporter_user_id = (SELECT public.current_app_user_id()))
);
CREATE POLICY support_feedback_insert_policy ON public.support_feedback_items
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND reporter_user_id = (SELECT public.current_app_user_id())
  AND (SELECT public.current_app_role()) IN ('owner','admin','dispatcher','estimator','technician')
);
CREATE POLICY support_feedback_update_policy ON public.support_feedback_items
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) IN ('owner','admin')
) WITH CHECK (org_id = (SELECT public.current_app_org_id()));

CREATE TABLE IF NOT EXISTS public.support_feedback_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  feedback_id uuid NOT NULL REFERENCES public.support_feedback_items(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  event_type text NOT NULL CONSTRAINT support_feedback_event_type_check CHECK (event_type IN ('created','triaged')),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_feedback_events_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS support_feedback_events_org_feedback_idx
  ON public.support_feedback_events (org_id, feedback_id, created_at);
ALTER TABLE public.support_feedback_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_feedback_events FORCE ROW LEVEL SECURITY;
CREATE POLICY support_feedback_events_select_policy ON public.support_feedback_events
FOR SELECT USING (
  org_id = (SELECT public.current_app_org_id())
  AND ((SELECT public.current_app_role()) IN ('owner','admin')
       OR actor_user_id = (SELECT public.current_app_user_id()))
);
CREATE POLICY support_feedback_events_insert_policy ON public.support_feedback_events
FOR INSERT WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND actor_user_id = (SELECT public.current_app_user_id())
  AND (SELECT public.current_app_role()) IN ('owner','admin','dispatcher','estimator','technician')
  AND EXISTS (SELECT 1 FROM public.support_feedback_items f
              WHERE f.id = support_feedback_events.feedback_id AND f.org_id = support_feedback_events.org_id)
);
