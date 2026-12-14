-- Crew assignment to a site visit: extends crew groups (beta fix-list
-- item 16, 20261214040000_add_crew_groups) from jobs to scheduled site
-- visits. Additive only: one new table, no existing table is altered
-- and no existing row is touched.
--
-- A site visit has no per-technician assignment primitive to compose
-- (unlike jobs, where job_crew_assignments snapshots the job_assignments
-- rows it created), so this row IS the assignment: member_user_ids
-- snapshots the crew group's active members at assign time, and later
-- membership changes do not rewrite who was sent to the visit. Removal
-- is the removed_at soft stamp, keeping assignment history.
--
-- The table carries a direct org_id with forced RLS, following the
-- job_crew_assignments pattern. Write policies spell the manager role
-- list out explicitly as current_app_role() IN ('owner', 'admin',
-- 'estimator', 'dispatcher'); do NOT "simplify" these back to
-- current_app_can_write(), whose deployed definition also includes
-- technician. Reads are org-scoped for staff; a restrictive policy
-- denies portal_customer sessions entirely (crew composition is
-- internal dispatch data, never customer-visible). Every write policy
-- also requires each referenced parent to belong to the caller's
-- organization via an EXISTS check, because PostgreSQL foreign-key
-- checks bypass RLS: org_id alone cannot prove a referenced crew group
-- or site visit is in the caller's org. Site visits carry no org_id of
-- their own (org comes through the project), so the visit check joins
-- site_visits to projects. Unlike jobs — assignment-scoped for
-- non-admins, hence app_job_belongs_to_caller_org() — projects are
-- org-visible to every staff role (projects_select_policy is a plain
-- org_id check; only portal_customer is narrowed, and portal sessions
-- are denied here anyway) and site_visits_select_policy composes
-- through projects, so a plain EXISTS join proves visit ownership
-- without denying service-authorized dispatcher writes; no SECURITY
-- DEFINER probe is needed. No grants to anon/authenticated: the
-- backend's request-scoped session (app.org_id / app.user_id /
-- app.role) is the only access path.

CREATE TABLE IF NOT EXISTS public.site_visit_crew_assignments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  site_visit_id uuid NOT NULL REFERENCES public.site_visits(id) ON DELETE CASCADE,
  crew_group_id uuid NOT NULL REFERENCES public.crew_groups(id) ON DELETE CASCADE,
  assigned_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  member_user_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_visit_crew_assignments_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS site_visit_crew_assignments_org_visit_idx
  ON public.site_visit_crew_assignments (org_id, site_visit_id, removed_at);
CREATE INDEX IF NOT EXISTS site_visit_crew_assignments_org_group_idx
  ON public.site_visit_crew_assignments (org_id, crew_group_id, removed_at);
-- A crew is assigned to a site visit at most once at a time; a second
-- active row would double the crew on Dispatch.
CREATE UNIQUE INDEX IF NOT EXISTS site_visit_crew_assignments_active_key
  ON public.site_visit_crew_assignments (site_visit_id, crew_group_id) WHERE removed_at IS NULL;

ALTER TABLE public.site_visit_crew_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_visit_crew_assignments FORCE ROW LEVEL SECURITY;

-- Site visit crew assignments: org-scoped staff reads; manager-only
-- writes. The crew group must belong to the caller's organization and
-- the site visit must belong to it too (through its project).
CREATE POLICY site_visit_crew_assignments_select_policy ON public.site_visit_crew_assignments
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY site_visit_crew_assignments_customer_portal_scope_policy ON public.site_visit_crew_assignments
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY site_visit_crew_assignments_insert_policy ON public.site_visit_crew_assignments
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.crew_groups WHERE crew_groups.id = site_visit_crew_assignments.crew_group_id AND crew_groups.org_id = (SELECT current_app_org_id()))
  AND EXISTS (SELECT 1 FROM public.site_visits JOIN public.projects ON projects.id = site_visits.project_id WHERE site_visits.id = site_visit_crew_assignments.site_visit_id AND projects.org_id = (SELECT current_app_org_id()))
);

CREATE POLICY site_visit_crew_assignments_update_policy ON public.site_visit_crew_assignments
FOR UPDATE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
) WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.crew_groups WHERE crew_groups.id = site_visit_crew_assignments.crew_group_id AND crew_groups.org_id = (SELECT current_app_org_id()))
  AND EXISTS (SELECT 1 FROM public.site_visits JOIN public.projects ON projects.id = site_visits.project_id WHERE site_visits.id = site_visit_crew_assignments.site_visit_id AND projects.org_id = (SELECT current_app_org_id()))
);

CREATE POLICY site_visit_crew_assignments_delete_policy ON public.site_visit_crew_assignments
FOR DELETE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
);
