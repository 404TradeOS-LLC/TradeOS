-- S065: project planning and quantity-takeoff MVP. Additive only: three
-- new tables, no existing table is altered and no existing row is touched.
--
-- A takeoff is project-scoped contractor-entered dimensions/quantities.
-- Each edit creates a new project_takeoff_revisions row whose lines JSONB
-- snapshots entered inputs + inspectable formula + server-calculated
-- quantity (app/modules/project-takeoff/calculation.ts); revisions are
-- immutable for tenant sessions — there is deliberately no UPDATE or
-- DELETE policy on revisions or applications, so a prior revision can
-- never be silently overwritten. Applying a reviewed revision to an
-- estimate goes through the existing Estimate Engine reviewed-add path
-- with a takeoff provenance sourceKey on each estimate line;
-- project_takeoff_applications records that explicit reviewed action and
-- its per-line results. No pricing data lives in these tables.
--
-- All three tables carry a direct org_id with forced RLS, following the
-- crew-groups pattern (20261214040000). Write policies spell the
-- crm.write role list out explicitly as current_app_role() IN ('owner',
-- 'admin', 'estimator', 'dispatcher'); do NOT "simplify" these back to
-- current_app_can_write(), whose deployed definition also includes
-- technician (technicians hold crm.read only, so they may read a takeoff
-- but never create, revise, review, or apply one). Reads are org-scoped
-- for staff; a restrictive policy denies portal_customer sessions
-- entirely (takeoffs are internal estimating data, never
-- customer-visible). Every write policy also requires each referenced
-- parent to belong to the caller's organization via an EXISTS check,
-- because PostgreSQL foreign-key checks bypass RLS: org_id alone cannot
-- prove a referenced project, takeoff, revision, or estimate is in the
-- caller's org. No grants to anon/authenticated: the backend's
-- request-scoped session (app.org_id / app.user_id / app.role) is the
-- only access path.

CREATE TABLE IF NOT EXISTS public.project_takeoffs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT project_takeoffs_name_check CHECK (char_length(btrim(name)) >= 1 AND char_length(name) <= 160),
  status text NOT NULL DEFAULT 'draft' CONSTRAINT project_takeoffs_status_check CHECK (status IN ('draft', 'reviewed')),
  current_revision integer NOT NULL DEFAULT 1 CONSTRAINT project_takeoffs_current_revision_check CHECK (current_revision >= 1),
  created_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_takeoffs_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS project_takeoffs_org_project_idx
  ON public.project_takeoffs (org_id, project_id);

CREATE TABLE IF NOT EXISTS public.project_takeoff_revisions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  takeoff_id uuid NOT NULL REFERENCES public.project_takeoffs(id) ON DELETE CASCADE,
  revision integer NOT NULL CONSTRAINT project_takeoff_revisions_revision_check CHECK (revision >= 1),
  lines jsonb NOT NULL CONSTRAINT project_takeoff_revisions_lines_check CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 200),
  note text CONSTRAINT project_takeoff_revisions_note_check CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_takeoff_revisions_pkey PRIMARY KEY (id),
  CONSTRAINT project_takeoff_revisions_takeoff_revision_key UNIQUE (takeoff_id, revision)
);
CREATE INDEX IF NOT EXISTS project_takeoff_revisions_org_takeoff_idx
  ON public.project_takeoff_revisions (org_id, takeoff_id);

CREATE TABLE IF NOT EXISTS public.project_takeoff_applications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  takeoff_id uuid NOT NULL REFERENCES public.project_takeoffs(id) ON DELETE CASCADE,
  revision_id uuid NOT NULL REFERENCES public.project_takeoff_revisions(id) ON DELETE CASCADE,
  revision integer NOT NULL CONSTRAINT project_takeoff_applications_revision_check CHECK (revision >= 1),
  estimate_id uuid NOT NULL REFERENCES public.estimates(id) ON DELETE CASCADE,
  line_results jsonb NOT NULL CONSTRAINT project_takeoff_applications_line_results_check CHECK (jsonb_typeof(line_results) = 'array'),
  applied_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_takeoff_applications_pkey PRIMARY KEY (id),
  CONSTRAINT project_takeoff_applications_revision_estimate_key UNIQUE (revision_id, estimate_id)
);
CREATE INDEX IF NOT EXISTS project_takeoff_applications_org_takeoff_idx
  ON public.project_takeoff_applications (org_id, takeoff_id);

ALTER TABLE public.project_takeoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_takeoffs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.project_takeoff_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_takeoff_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.project_takeoff_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_takeoff_applications FORCE ROW LEVEL SECURITY;

-- Takeoffs: org-scoped staff reads; crm.write roles write. The project
-- must belong to the caller's organization.
CREATE POLICY project_takeoffs_select_policy ON public.project_takeoffs
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY project_takeoffs_customer_portal_scope_policy ON public.project_takeoffs
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY project_takeoffs_insert_policy ON public.project_takeoffs
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.projects WHERE projects.id = project_takeoffs.project_id AND projects.org_id = (SELECT current_app_org_id()))
);

CREATE POLICY project_takeoffs_update_policy ON public.project_takeoffs
FOR UPDATE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
) WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.projects WHERE projects.id = project_takeoffs.project_id AND projects.org_id = (SELECT current_app_org_id()))
);

-- No DELETE policy on project_takeoffs: a takeoff and its revision
-- history are retained; there is no delete surface in the MVP.

-- Revisions: org-scoped staff reads; crm.write roles may only INSERT a
-- new revision of a takeoff in their organization. No UPDATE/DELETE
-- policy: prior revisions are retained, never silently overwritten.
CREATE POLICY project_takeoff_revisions_select_policy ON public.project_takeoff_revisions
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY project_takeoff_revisions_customer_portal_scope_policy ON public.project_takeoff_revisions
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY project_takeoff_revisions_insert_policy ON public.project_takeoff_revisions
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.project_takeoffs WHERE project_takeoffs.id = project_takeoff_revisions.takeoff_id AND project_takeoffs.org_id = (SELECT current_app_org_id()))
);

-- Applications: org-scoped staff reads; crm.write roles may only INSERT
-- the record of a reviewed application whose takeoff, revision, and
-- estimate all belong to their organization. No UPDATE/DELETE policy:
-- the provenance record is append-only.
CREATE POLICY project_takeoff_applications_select_policy ON public.project_takeoff_applications
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY project_takeoff_applications_customer_portal_scope_policy ON public.project_takeoff_applications
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY project_takeoff_applications_insert_policy ON public.project_takeoff_applications
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.project_takeoffs WHERE project_takeoffs.id = project_takeoff_applications.takeoff_id AND project_takeoffs.org_id = (SELECT current_app_org_id()))
  AND EXISTS (SELECT 1 FROM public.project_takeoff_revisions WHERE project_takeoff_revisions.id = project_takeoff_applications.revision_id AND project_takeoff_revisions.takeoff_id = project_takeoff_applications.takeoff_id AND project_takeoff_revisions.org_id = (SELECT current_app_org_id()))
  AND EXISTS (SELECT 1 FROM public.estimates WHERE estimates.id = project_takeoff_applications.estimate_id AND estimates.org_id = (SELECT current_app_org_id()))
);
