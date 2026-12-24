-- S102: deposit + payment-schedule terms (design approved 2026-12-21, D1-D9).
-- Additive only: four new tables plus one nullable invoice column. No
-- existing column is altered, no legacy schedule is backfilled (D8), and
-- proposals.payment_schedule_json stays readable during the dual-read window.
--
--   proposal_payment_terms          authored terms, 1:1 with a proposal
--   proposal_payment_schedule_rows  authored rows (deposit = row 1, D1;
--                                   remainder row allowed, D2; integer
--                                   cents + basis points, sum to finalPrice, D7)
--   billing_plans                   frozen at acceptance, one per proposal
--   billing_milestones              the accepted ledger; change orders append
--                                   adjustment rows (D6); due triggers set
--                                   visibility state only (D4)
--   invoices.billing_milestone_id   the invoice that billed a milestone (1:1 v1)
--
-- Tenant scope mirrors proposal_selections: each row carries its own org_id
-- (set by the service from the owning proposal/project, never caller input)
-- and forced RLS scopes reads/writes to the session org. Portal customers
-- read only their own project's terms/plan/milestones (restrictive scope
-- policies, same parent-scope pattern as selections/allowances), and the
-- portal acceptance transaction may INSERT the frozen plan + milestones for
-- exactly the proposal named by app.portal_proposal_id — the same narrow
-- shape as the portal proposal-response policies (20261124150000). Portal
-- sessions get no UPDATE/DELETE on any of these tables.
--
-- Rollback: revert code and leave the tables; old code never reads them.

CREATE TABLE IF NOT EXISTS public.proposal_payment_terms (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  proposal_id uuid NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  -- total_cents = 0 marks unpriced authored terms (intake draft, price deferred).
  total_cents bigint NOT NULL CONSTRAINT proposal_payment_terms_total_check CHECK (total_cents >= 0),
  payment_terms_note text CONSTRAINT proposal_payment_terms_note_check CHECK (payment_terms_note IS NULL OR char_length(payment_terms_note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proposal_payment_terms_pkey PRIMARY KEY (id),
  CONSTRAINT proposal_payment_terms_proposal_key UNIQUE (proposal_id)
);

CREATE TABLE IF NOT EXISTS public.proposal_payment_schedule_rows (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  terms_id uuid NOT NULL REFERENCES public.proposal_payment_terms(id) ON DELETE CASCADE,
  sort_order integer NOT NULL CONSTRAINT proposal_payment_schedule_rows_sort_check CHECK (sort_order BETWEEN 0 AND 11),
  kind text NOT NULL DEFAULT 'milestone' CONSTRAINT proposal_payment_schedule_rows_kind_check CHECK (kind IN ('deposit', 'milestone', 'final')),
  label text NOT NULL CONSTRAINT proposal_payment_schedule_rows_label_check CHECK (char_length(label) BETWEEN 1 AND 120),
  basis text NOT NULL CONSTRAINT proposal_payment_schedule_rows_basis_check CHECK (basis IN ('percent', 'fixed', 'remainder')),
  percent_bp integer CONSTRAINT proposal_payment_schedule_rows_percent_check CHECK (percent_bp IS NULL OR percent_bp BETWEEN 1 AND 10000),
  fixed_cents bigint CONSTRAINT proposal_payment_schedule_rows_fixed_check CHECK (fixed_cents IS NULL OR fixed_cents > 0),
  amount_cents bigint NOT NULL CONSTRAINT proposal_payment_schedule_rows_amount_check CHECK (amount_cents >= 0),
  due_trigger text NOT NULL DEFAULT 'manual' CONSTRAINT proposal_payment_schedule_rows_trigger_check CHECK (due_trigger IN ('on_acceptance', 'on_job_start', 'on_completion', 'fixed_date', 'manual')),
  due_date date,
  notes text CONSTRAINT proposal_payment_schedule_rows_notes_check CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proposal_payment_schedule_rows_pkey PRIMARY KEY (id),
  CONSTRAINT proposal_payment_schedule_rows_basis_shape_check CHECK (
    (basis = 'percent' AND percent_bp IS NOT NULL AND fixed_cents IS NULL)
    OR (basis = 'fixed' AND fixed_cents IS NOT NULL AND percent_bp IS NULL)
    OR (basis = 'remainder' AND percent_bp IS NULL AND fixed_cents IS NULL)
  ),
  CONSTRAINT proposal_payment_schedule_rows_due_date_shape_check CHECK (
    (due_trigger = 'fixed_date' AND due_date IS NOT NULL)
    OR (due_trigger <> 'fixed_date' AND due_date IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS proposal_payment_schedule_rows_terms_sort_idx
  ON public.proposal_payment_schedule_rows (terms_id, sort_order);

CREATE TABLE IF NOT EXISTS public.billing_plans (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  proposal_id uuid NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  total_cents bigint NOT NULL CONSTRAINT billing_plans_total_check CHECK (total_cents > 0),
  payment_terms_note text CONSTRAINT billing_plans_note_check CHECK (payment_terms_note IS NULL OR char_length(payment_terms_note) <= 2000),
  accepted_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_plans_pkey PRIMARY KEY (id),
  CONSTRAINT billing_plans_proposal_key UNIQUE (proposal_id)
);
CREATE INDEX IF NOT EXISTS billing_plans_org_project_idx
  ON public.billing_plans (org_id, project_id);

CREATE TABLE IF NOT EXISTS public.billing_milestones (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.billing_plans(id) ON DELETE CASCADE,
  sort_order integer NOT NULL CONSTRAINT billing_milestones_sort_check CHECK (sort_order >= 0),
  kind text NOT NULL CONSTRAINT billing_milestones_kind_check CHECK (kind IN ('deposit', 'milestone', 'final')),
  label text NOT NULL CONSTRAINT billing_milestones_label_check CHECK (char_length(label) BETWEEN 1 AND 120),
  -- Frozen cent amount; negative only for change-order credit adjustments.
  amount_cents bigint NOT NULL CONSTRAINT billing_milestones_amount_check CHECK (amount_cents <> 0),
  due_trigger text NOT NULL CONSTRAINT billing_milestones_trigger_check CHECK (due_trigger IN ('on_acceptance', 'on_job_start', 'on_completion', 'fixed_date', 'manual')),
  due_date date,
  due_at timestamptz,
  status text NOT NULL DEFAULT 'scheduled' CONSTRAINT billing_milestones_status_check CHECK (status IN ('scheduled', 'due', 'invoiced', 'partially_paid', 'paid', 'waived', 'void')),
  invoice_id uuid,
  change_order_id uuid REFERENCES public.change_orders(id) ON DELETE SET NULL,
  waive_reason text CONSTRAINT billing_milestones_waive_check CHECK (waive_reason IS NULL OR char_length(waive_reason) BETWEEN 1 AND 500),
  notes text CONSTRAINT billing_milestones_notes_check CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_milestones_pkey PRIMARY KEY (id),
  CONSTRAINT billing_milestones_invoice_key UNIQUE (invoice_id),
  CONSTRAINT billing_milestones_change_order_key UNIQUE (change_order_id),
  CONSTRAINT billing_milestones_due_date_shape_check CHECK (
    (due_trigger = 'fixed_date' AND due_date IS NOT NULL)
    OR (due_trigger <> 'fixed_date' AND due_date IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS billing_milestones_org_plan_sort_idx
  ON public.billing_milestones (org_id, plan_id, sort_order);

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS billing_milestone_id uuid
  REFERENCES public.billing_milestones(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_billing_milestone_key
  ON public.invoices (billing_milestone_id);

-- FK checks bypass RLS: an invoice may only link a milestone from its own
-- org and project, never reserve a foreign org's milestone UUID.
CREATE OR REPLACE FUNCTION public.guard_invoice_billing_milestone_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.billing_milestone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.billing_milestones milestone
    JOIN public.billing_plans plan ON plan.id = milestone.plan_id
    JOIN public.projects project ON project.id = NEW.project_id
    WHERE milestone.id = NEW.billing_milestone_id
      AND milestone.org_id = project.org_id
      AND plan.org_id = project.org_id
      AND plan.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'billing milestone does not belong to the invoice org/project'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER invoices_billing_milestone_scope_guard
BEFORE INSERT OR UPDATE OF billing_milestone_id, project_id ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_billing_milestone_scope();

-- Same FK-bypasses-RLS class: a milestone's change-order reference must
-- belong to the plan's org and project, never reserve a foreign CO UUID.
CREATE OR REPLACE FUNCTION public.guard_billing_milestone_change_order_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.change_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.change_orders change_order
    JOIN public.projects project ON project.id = change_order.project_id
    JOIN public.billing_plans plan ON plan.id = NEW.plan_id
    WHERE change_order.id = NEW.change_order_id
      AND project.org_id = NEW.org_id
      AND plan.org_id = NEW.org_id
      AND change_order.project_id = plan.project_id
  ) THEN
    RAISE EXCEPTION 'change order does not belong to the billing plan org/project'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER billing_milestones_change_order_scope_guard
BEFORE INSERT OR UPDATE OF change_order_id, plan_id, org_id ON public.billing_milestones
FOR EACH ROW EXECUTE FUNCTION public.guard_billing_milestone_change_order_scope();

ALTER TABLE public.proposal_payment_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_payment_terms FORCE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_payment_schedule_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_payment_schedule_rows FORCE ROW LEVEL SECURITY;
ALTER TABLE public.billing_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE public.billing_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_milestones FORCE ROW LEVEL SECURITY;

-- Staff org scope: read own org; commercial writes only for operations
-- writers (owner/admin/dispatcher/estimator — billing.write holders).
-- Technicians hold billing.read only (20261219070000 precedent), so
-- current_app_can_write() must not grant them terms/milestone writes;
-- their one legitimate write (job-triggered due state) is narrowly
-- authorized below with column-guard triggers.
-- Write policies also pin the parent row to the same org: FK checks bypass
-- RLS, so org_id alone would let an own-org row reference a foreign
-- proposal/project/plan (the change_order_billings lesson).
CREATE POLICY proposal_payment_terms_select_policy ON public.proposal_payment_terms
FOR SELECT USING (org_id = (SELECT public.current_app_org_id()));
CREATE POLICY proposal_payment_terms_write_policy ON public.proposal_payment_terms
FOR ALL USING (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.proposals proposal
    JOIN public.projects project ON project.id = proposal.project_id
    WHERE proposal.id = proposal_payment_terms.proposal_id
      AND project.org_id = proposal_payment_terms.org_id
  )
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.proposals proposal
    JOIN public.projects project ON project.id = proposal.project_id
    WHERE proposal.id = proposal_payment_terms.proposal_id
      AND project.org_id = proposal_payment_terms.org_id
  )
);

CREATE POLICY proposal_payment_schedule_rows_select_policy ON public.proposal_payment_schedule_rows
FOR SELECT USING (org_id = (SELECT public.current_app_org_id()));
CREATE POLICY proposal_payment_schedule_rows_write_policy ON public.proposal_payment_schedule_rows
FOR ALL USING (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.proposal_payment_terms terms
    WHERE terms.id = proposal_payment_schedule_rows.terms_id
      AND terms.org_id = proposal_payment_schedule_rows.org_id
  )
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.proposal_payment_terms terms
    WHERE terms.id = proposal_payment_schedule_rows.terms_id
      AND terms.org_id = proposal_payment_schedule_rows.org_id
  )
);

CREATE POLICY billing_plans_select_policy ON public.billing_plans
FOR SELECT USING (org_id = (SELECT public.current_app_org_id()));
CREATE POLICY billing_plans_write_policy ON public.billing_plans
FOR ALL USING (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.projects project
    WHERE project.id = billing_plans.project_id
      AND project.org_id = billing_plans.org_id
  )
  AND EXISTS (
    SELECT 1 FROM public.proposals proposal
    WHERE proposal.id = billing_plans.proposal_id
      AND proposal.project_id = billing_plans.project_id
  )
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.projects project
    WHERE project.id = billing_plans.project_id
      AND project.org_id = billing_plans.org_id
  )
  AND EXISTS (
    SELECT 1 FROM public.proposals proposal
    WHERE proposal.id = billing_plans.proposal_id
      AND proposal.project_id = billing_plans.project_id
  )
);

CREATE POLICY billing_milestones_select_policy ON public.billing_milestones
FOR SELECT USING (org_id = (SELECT public.current_app_org_id()));
CREATE POLICY billing_milestones_write_policy ON public.billing_milestones
FOR ALL USING (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.billing_plans plan
    WHERE plan.id = billing_milestones.plan_id
      AND plan.org_id = billing_milestones.org_id
  )
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id()) AND (SELECT public.current_app_can_write_operations())
  AND EXISTS (
    SELECT 1 FROM public.billing_plans plan
    WHERE plan.id = billing_milestones.plan_id
      AND plan.org_id = billing_milestones.org_id
  )
);

-- Technician job-trigger path: field arrival/completion marks the job's
-- own on_job_start/on_completion milestones due (visibility only). RLS
-- cannot restrict columns, so guard triggers pin every other column;
-- a technician session can neither re-price, waive, insert, nor delete.
CREATE POLICY billing_milestones_job_trigger_update_policy ON public.billing_milestones
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) = 'technician'
  AND (
    status = 'scheduled'
    OR (status IN ('invoiced', 'partially_paid') AND due_at IS NULL)
  )
  AND due_trigger IN ('on_job_start', 'on_completion')
  AND EXISTS (
    SELECT 1
    FROM public.billing_plans plan
    JOIN public.jobs job ON job.id = plan.job_id
    JOIN public.job_assignments assignment
      ON assignment.job_id = job.id
      AND assignment.user_id = (SELECT public.current_app_user_id())
      AND assignment.removed_at IS NULL
    WHERE plan.id = billing_milestones.plan_id
      AND plan.org_id = billing_milestones.org_id
      AND job.org_id = billing_milestones.org_id
  )
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) = 'technician'
  AND status IN ('due', 'invoiced', 'partially_paid')
  AND due_at IS NOT NULL
  AND due_trigger IN ('on_job_start', 'on_completion')
  AND EXISTS (
    SELECT 1
    FROM public.billing_plans plan
    JOIN public.jobs job ON job.id = plan.job_id
    JOIN public.job_assignments assignment
      ON assignment.job_id = job.id
      AND assignment.user_id = (SELECT public.current_app_user_id())
      AND assignment.removed_at IS NULL
    WHERE plan.id = billing_milestones.plan_id
      AND plan.org_id = billing_milestones.org_id
      AND job.org_id = billing_milestones.org_id
  )
);

CREATE POLICY billing_plans_job_link_update_policy ON public.billing_plans
FOR UPDATE USING (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) = 'technician'
  AND job_id IS NULL
) WITH CHECK (
  org_id = (SELECT public.current_app_org_id())
  AND (SELECT public.current_app_role()) = 'technician'
  AND job_id IS NOT NULL
  -- FK checks bypass RLS: the linked job must be the plan's own job
  -- (same org, project, and source proposal), never a foreign job.
  AND EXISTS (
    SELECT 1 FROM public.jobs AS job
    WHERE job.id = billing_plans.job_id
      AND job.org_id = billing_plans.org_id
      AND job.project_id = billing_plans.project_id
      AND job.source_proposal_id = billing_plans.proposal_id
  )
);

CREATE OR REPLACE FUNCTION public.guard_billing_milestone_technician_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF public.current_app_role() = 'technician' THEN
    IF NOT (
         (OLD.status = 'scheduled' AND NEW.status = 'due')
         OR (
           OLD.status IN ('invoiced', 'partially_paid')
           AND NEW.status = OLD.status
           AND OLD.due_at IS NULL
         )
       )
       OR NEW.due_at IS NULL
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
       OR NEW.sort_order IS DISTINCT FROM OLD.sort_order
       OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.label IS DISTINCT FROM OLD.label
       OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
       OR NEW.due_trigger IS DISTINCT FROM OLD.due_trigger
       OR NEW.due_date IS DISTINCT FROM OLD.due_date
       OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
       OR NEW.change_order_id IS DISTINCT FROM OLD.change_order_id
       OR NEW.waive_reason IS DISTINCT FROM OLD.waive_reason
       OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'technician sessions may only mark job-triggered milestones due'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER billing_milestones_technician_update_guard
BEFORE UPDATE ON public.billing_milestones
FOR EACH ROW EXECUTE FUNCTION public.guard_billing_milestone_technician_update();

CREATE OR REPLACE FUNCTION public.guard_billing_plan_technician_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF public.current_app_role() = 'technician' THEN
    IF OLD.job_id IS NOT NULL OR NEW.job_id IS NULL
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id
       OR NEW.total_cents IS DISTINCT FROM OLD.total_cents
       OR NEW.payment_terms_note IS DISTINCT FROM OLD.payment_terms_note
       OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'technician sessions may only link a billing plan to its job'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER billing_plans_technician_update_guard
BEFORE UPDATE ON public.billing_plans
FOR EACH ROW EXECUTE FUNCTION public.guard_billing_plan_technician_update();

-- Portal read scope: a portal session carries the contractor's app.org_id, so
-- the org-wide SELECT policies above would expose every customer's schedule.
-- Restrict portal reads to the verified customer's own projects.
CREATE POLICY proposal_payment_terms_customer_portal_scope_policy ON public.proposal_payment_terms
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
  OR EXISTS (
    SELECT 1
    FROM public.proposals proposal
    JOIN public.projects project ON project.id = proposal.project_id
    WHERE proposal.id = proposal_payment_terms.proposal_id
      AND project.org_id = (SELECT public.current_app_org_id())
      AND project.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

CREATE POLICY proposal_payment_schedule_rows_customer_portal_scope_policy ON public.proposal_payment_schedule_rows
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
  OR EXISTS (
    SELECT 1
    FROM public.proposal_payment_terms terms
    JOIN public.proposals proposal ON proposal.id = terms.proposal_id
    JOIN public.projects project ON project.id = proposal.project_id
    WHERE terms.id = proposal_payment_schedule_rows.terms_id
      AND project.org_id = (SELECT public.current_app_org_id())
      AND project.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

CREATE POLICY billing_plans_customer_portal_scope_policy ON public.billing_plans
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
  OR EXISTS (
    SELECT 1
    FROM public.projects project
    WHERE project.id = billing_plans.project_id
      AND project.org_id = (SELECT public.current_app_org_id())
      AND project.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

CREATE POLICY billing_milestones_customer_portal_scope_policy ON public.billing_milestones
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
  OR EXISTS (
    SELECT 1
    FROM public.billing_plans plan
    JOIN public.projects project ON project.id = plan.project_id
    WHERE plan.id = billing_milestones.plan_id
      AND project.org_id = (SELECT public.current_app_org_id())
      AND project.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

-- Portal acceptance freeze: the accepting customer's transaction may insert
-- the billing plan + milestones for exactly the proposal it is accepting
-- (app.portal_proposal_id, set by ProposalsService.acceptAsPortalCustomer),
-- in its own org, for its own project. Insert-only; no update/delete.
CREATE POLICY billing_plans_portal_acceptance_insert_policy ON public.billing_plans
FOR INSERT WITH CHECK (
  (SELECT public.current_app_role()) = 'portal_customer'
  AND org_id = (SELECT public.current_app_org_id())
  AND proposal_id::text = (SELECT public.current_app_portal_proposal_id())
  AND EXISTS (
    SELECT 1
    FROM public.projects project
    WHERE project.id = billing_plans.project_id
      AND project.org_id = (SELECT public.current_app_org_id())
      AND project.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

CREATE POLICY billing_milestones_portal_acceptance_insert_policy ON public.billing_milestones
FOR INSERT WITH CHECK (
  (SELECT public.current_app_role()) = 'portal_customer'
  AND org_id = (SELECT public.current_app_org_id())
  AND EXISTS (
    SELECT 1
    FROM public.billing_plans plan
    WHERE plan.id = billing_milestones.plan_id
      AND plan.org_id = (SELECT public.current_app_org_id())
      AND plan.proposal_id::text = (SELECT public.current_app_portal_proposal_id())
  )
);
