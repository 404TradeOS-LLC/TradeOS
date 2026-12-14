-- Beta fix-list item 16: crew groups. Additive only: three new tables, no
-- existing table is altered and no existing row is touched.
--
-- A crew group is a named, persistent set of crew members (crew_groups +
-- crew_group_members) that dispatch can assign to a job as one unit
-- (job_crew_assignments). Design: docs/athena/roadmap/
-- athena-scheduling-design.md section 3.2, Option A. Individual assignment
-- stays in job_assignments; a crew assignment composes those rows, it does
-- not replace them. job_crew_assignments.assignment_ids snapshots exactly
-- the job_assignments rows the crew assignment created or reactivated, so
-- removing a crew from a job removes only those rows and never an
-- individually-added assignment for the same person. The index-aligned
-- assignment_assigned_ats snapshots each row's assigned_at at that moment:
-- a declined assignment is reactivated in place under the same id with a
-- fresh assigned_at, so crew removal verifies the incarnation before
-- removing and never removes a newer reactivation it does not own.
--
-- All three tables carry a direct org_id with forced RLS, following the
-- closeout-workspace pattern (20261124120000). Write policies spell the
-- manager role list out explicitly as current_app_role() IN ('owner',
-- 'admin', 'estimator', 'dispatcher'); do NOT "simplify" these back to
-- current_app_can_write(), whose deployed definition also includes
-- technician. Reads are org-scoped for staff; a restrictive policy denies
-- portal_customer sessions entirely (crew composition is internal dispatch
-- data, never customer-visible). Every write policy also requires each
-- referenced parent to belong to the caller's organization via an EXISTS
-- check, because PostgreSQL foreign-key checks bypass RLS: org_id alone
-- cannot prove a referenced crew group or job is in the caller's org. The
-- job check goes through app_job_belongs_to_caller_org() (defined in
-- 20261124120000) because jobs are assignment-scoped for non-admins, so a
-- plain EXISTS on jobs would deny service-authorized dispatcher writes.
-- No grants to anon/authenticated: the backend's request-scoped session
-- (app.org_id / app.user_id / app.role) is the only access path.

CREATE TABLE IF NOT EXISTS public.crew_groups (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT crew_groups_name_check CHECK (char_length(btrim(name)) >= 1 AND char_length(name) <= 120),
  lead_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_groups_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS crew_groups_org_active_idx
  ON public.crew_groups (org_id, is_active);
-- One active crew per name per org: dispatchers refer to crews by name, so
-- two active "Framing crew" rows would make assignment ambiguous. Inactive
-- groups keep their name for history and do not block reuse.
CREATE UNIQUE INDEX IF NOT EXISTS crew_groups_org_name_active_key
  ON public.crew_groups (org_id, lower(btrim(name))) WHERE is_active;

CREATE TABLE IF NOT EXISTS public.crew_group_members (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  crew_group_id uuid NOT NULL REFERENCES public.crew_groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  joined_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_group_members_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS crew_group_members_org_group_idx
  ON public.crew_group_members (org_id, crew_group_id, removed_at);
CREATE INDEX IF NOT EXISTS crew_group_members_org_user_idx
  ON public.crew_group_members (org_id, user_id, removed_at);
-- Membership history is kept (removed_at), but a user is an active member
-- of a group at most once.
CREATE UNIQUE INDEX IF NOT EXISTS crew_group_members_active_key
  ON public.crew_group_members (crew_group_id, user_id) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.job_crew_assignments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  crew_group_id uuid NOT NULL REFERENCES public.crew_groups(id) ON DELETE CASCADE,
  assigned_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  assignment_ids uuid[] NOT NULL DEFAULT '{}',
  assignment_assigned_ats timestamptz[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_crew_assignments_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS job_crew_assignments_org_job_idx
  ON public.job_crew_assignments (org_id, job_id, removed_at);
CREATE INDEX IF NOT EXISTS job_crew_assignments_org_group_idx
  ON public.job_crew_assignments (org_id, crew_group_id, removed_at);
-- A crew is assigned to a job at most once at a time; a second active row
-- would double the crew aggregation on Today/Dispatch.
CREATE UNIQUE INDEX IF NOT EXISTS job_crew_assignments_active_key
  ON public.job_crew_assignments (job_id, crew_group_id) WHERE removed_at IS NULL;

ALTER TABLE public.crew_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crew_groups FORCE ROW LEVEL SECURITY;
ALTER TABLE public.crew_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crew_group_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.job_crew_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_crew_assignments FORCE ROW LEVEL SECURITY;

-- Crew groups: org-scoped staff reads; manager-only writes. The lead, when
-- set, must be a member of the caller's organization.
CREATE POLICY crew_groups_select_policy ON public.crew_groups
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY crew_groups_customer_portal_scope_policy ON public.crew_groups
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY crew_groups_insert_policy ON public.crew_groups
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND (lead_user_id IS NULL OR EXISTS (SELECT 1 FROM public.organization_memberships WHERE organization_memberships.user_id = crew_groups.lead_user_id AND organization_memberships.org_id = (SELECT current_app_org_id()) AND organization_memberships.status = 'active'))
);

CREATE POLICY crew_groups_update_policy ON public.crew_groups
FOR UPDATE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
) WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND (lead_user_id IS NULL OR EXISTS (SELECT 1 FROM public.organization_memberships WHERE organization_memberships.user_id = crew_groups.lead_user_id AND organization_memberships.org_id = (SELECT current_app_org_id()) AND organization_memberships.status = 'active'))
);

CREATE POLICY crew_groups_delete_policy ON public.crew_groups
FOR DELETE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
);

-- Crew group members: org-scoped staff reads; manager-only writes. The
-- group and the member must both belong to the caller's organization.
CREATE POLICY crew_group_members_select_policy ON public.crew_group_members
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY crew_group_members_customer_portal_scope_policy ON public.crew_group_members
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY crew_group_members_insert_policy ON public.crew_group_members
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.crew_groups WHERE crew_groups.id = crew_group_members.crew_group_id AND crew_groups.org_id = (SELECT current_app_org_id()))
  AND EXISTS (SELECT 1 FROM public.organization_memberships WHERE organization_memberships.user_id = crew_group_members.user_id AND organization_memberships.org_id = (SELECT current_app_org_id()) AND organization_memberships.status = 'active')
);

-- Update: an active (removed_at IS NULL) member row must reference an
-- active org membership, so additions/reactivations cannot resurrect a
-- disabled member. A soft-removed row (removed_at IS NOT NULL) may
-- reference a membership of any status: removing a crew member whose org
-- membership was disabled is exactly the cleanup this must permit, and
-- the membership row must still exist in the caller's org so a removed
-- row cannot be repointed at a foreign user.
CREATE POLICY crew_group_members_update_policy ON public.crew_group_members
FOR UPDATE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
) WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.crew_groups WHERE crew_groups.id = crew_group_members.crew_group_id AND crew_groups.org_id = (SELECT current_app_org_id()))
  AND EXISTS (SELECT 1 FROM public.organization_memberships WHERE organization_memberships.user_id = crew_group_members.user_id AND organization_memberships.org_id = (SELECT current_app_org_id()) AND (crew_group_members.removed_at IS NOT NULL OR organization_memberships.status = 'active'))
);

CREATE POLICY crew_group_members_delete_policy ON public.crew_group_members
FOR DELETE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
);

-- Job crew assignments: org-scoped staff reads; manager-only writes. The
-- crew group must belong to the caller's organization and the job must
-- belong to it too (via the SECURITY DEFINER probe, since jobs are
-- assignment-scoped for non-admins).
CREATE POLICY job_crew_assignments_select_policy ON public.job_crew_assignments
FOR SELECT USING (
  org_id = (SELECT current_app_org_id())
);

CREATE POLICY job_crew_assignments_customer_portal_scope_policy ON public.job_crew_assignments
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) <> 'portal_customer'
);

CREATE POLICY job_crew_assignments_insert_policy ON public.job_crew_assignments
FOR INSERT WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.crew_groups WHERE crew_groups.id = job_crew_assignments.crew_group_id AND crew_groups.org_id = (SELECT current_app_org_id()))
  AND public.app_job_belongs_to_caller_org(job_crew_assignments.job_id)
);

CREATE POLICY job_crew_assignments_update_policy ON public.job_crew_assignments
FOR UPDATE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
) WITH CHECK (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
  AND EXISTS (SELECT 1 FROM public.crew_groups WHERE crew_groups.id = job_crew_assignments.crew_group_id AND crew_groups.org_id = (SELECT current_app_org_id()))
  AND public.app_job_belongs_to_caller_org(job_crew_assignments.job_id)
);

CREATE POLICY job_crew_assignments_delete_policy ON public.job_crew_assignments
FOR DELETE USING (
  org_id = (SELECT current_app_org_id())
  AND (current_app_role() IN ('owner', 'admin', 'estimator', 'dispatcher'))
);
