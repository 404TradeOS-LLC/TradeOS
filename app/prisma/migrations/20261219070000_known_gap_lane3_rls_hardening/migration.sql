-- KNOWN-GAP Lane 3 (Suite A policy-matrix findings, PR #1480; Billy
-- approved the KNOWN-GAP fix lane Dec 19, 2026). Policy-only hardening:
-- no table, column or row is created, altered or deleted. Every policy
-- keeps its existing name, command and tenant-scope shape; only the role
-- predicate narrows, so the Suite A policy inventory is unchanged and
-- only the declared behavioral cells listed in the PR flip.
--
-- Why targeted policies instead of narrowing the shared helpers:
-- current_app_can_write() (owner/admin/estimator/dispatcher/technician)
-- and current_app_can_administer() (owner/admin/dispatcher) are load
-- bearing for legitimate flows the app RBAC grants those roles --
-- technician notes/activity writes ride can_write, dispatcher
-- company/settings/brand writes ride can_administer (settings.manage /
-- company.manage), and dispatcher membership reads feed dispatch/crew
-- pickers. Narrowing either helper globally would break those flows.
-- The gaps are therefore closed per surface below, following the crew
-- migrations' precedent of spelling the intended role set out instead
-- of reusing the broader helper.
--
-- GAP-TECHNICIAN-WRITE: technician holds crm.read/billing.read/
-- notes.write only, yet can_write let a technician session insert,
-- update and delete customers, projects, files, estimates, proposals,
-- contracts, change orders, invoices, payments and site visits at the
-- DB layer. Those 13 write policies move to a dedicated operations
-- writer predicate (the crm.write / billing.write / documents.manage
-- holders: owner, admin, dispatcher, legacy estimator). Portal
-- policies on proposals/contracts/invoices/projects are separate
-- permissive policies and are untouched. Technician notes (comments),
-- activity and other field writes keep can_write.
--
-- GAP-DISPATCHER-TEAM: team.manage is owner/admin, yet can_administer
-- let a dispatcher session insert/update/delete organization
-- memberships. The membership write policy now requires owner/admin
-- (or the provisioning plane invite-accept/signup already use).
-- Membership SELECT is deliberately unchanged: dispatch and crew
-- pickers list org members under a dispatcher session.
--
-- GAP-USERS-INSERT-FOREIGN: users has no org_id, so an administer
-- predicate cannot bind a new row to the caller's org -- any org's
-- owner/admin/dispatcher could insert arbitrary user rows. Every real
-- user-creation flow already runs on the provisioning plane
-- (organization provisioning, invite accept, and verified owner/admin
-- member creation in AdminDashboardService, which sets
-- app.provisioning only after a database-verified administrator
-- check), so insert is provisioning-only. The same administer breadth
-- let a dispatcher update any same-org user row (including
-- password_hash); users_update now requires self, provisioning, or
-- owner/admin of the target user's organization, mirroring the
-- org-bound users_select_policy.
--
-- GAP-ESTIMATOR-CREW-MEMBER: crew write policies listed estimator, but
-- their membership EXISTS subquery is filtered by
-- organization_memberships RLS, which estimator cannot see for other
-- users, so estimator crew-member insert/update failed closed while
-- delete succeeded. The service layer already defines the crew
-- manager set as owner/admin/dispatcher (CrewGroupsService and
-- JobsService MANAGER_ROLES; estimator is refused there), so the DB
-- role list is aligned to that set instead of widening membership
-- visibility for a legacy role. Estimator crew writes now deny
-- consistently across insert/update/delete on all four crew tables.

create or replace function public.current_app_can_write_operations() returns boolean
language sql stable
set search_path = ''
as $function$
  select coalesce(
    public.current_app_role() in ('owner', 'admin', 'dispatcher', 'estimator'),
    false
  )
$function$;

-- Direct org-scoped commercial/CRM tables.
drop policy if exists customers_write_policy on public.customers;
create policy customers_write_policy on public.customers
for all using (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists projects_write_policy on public.projects;
create policy projects_write_policy on public.projects
for all using (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists estimates_write_policy on public.estimates;
create policy estimates_write_policy on public.estimates
for all using (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists payments_write_policy on public.payments;
create policy payments_write_policy on public.payments
for all using (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select current_app_org_id()) and (select public.current_app_can_write_operations())
);

-- Child records inherit tenant scope through a protected parent row;
-- the EXISTS shapes are preserved exactly, only the role predicate
-- narrows from current_app_can_write() to the operations writer set.
drop policy if exists estimate_line_items_write_policy on public.estimate_line_items;
create policy estimate_line_items_write_policy on public.estimate_line_items
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.estimates where estimates.id = estimate_line_items.estimate_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.estimates where estimates.id = estimate_line_items.estimate_id
  )
);

drop policy if exists change_orders_write_policy on public.change_orders;
create policy change_orders_write_policy on public.change_orders
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = change_orders.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = change_orders.project_id
  )
);

drop policy if exists proposals_write_policy on public.proposals;
create policy proposals_write_policy on public.proposals
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = proposals.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = proposals.project_id
  )
);

drop policy if exists invoices_write_policy on public.invoices;
create policy invoices_write_policy on public.invoices
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = invoices.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = invoices.project_id
  )
);

drop policy if exists invoice_line_items_write_policy on public.invoice_line_items;
create policy invoice_line_items_write_policy on public.invoice_line_items
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.invoices
    join public.projects on projects.id = invoices.project_id
    where invoices.id = invoice_line_items.invoice_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.invoices
    join public.projects on projects.id = invoices.project_id
    where invoices.id = invoice_line_items.invoice_id
  )
);

drop policy if exists contracts_write_policy on public.contracts;
create policy contracts_write_policy on public.contracts
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = contracts.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = contracts.project_id
  )
);

drop policy if exists site_visits_write_policy on public.site_visits;
create policy site_visits_write_policy on public.site_visits
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = site_visits.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = site_visits.project_id
  )
);

drop policy if exists project_files_write_policy on public.project_files;
create policy project_files_write_policy on public.project_files
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = project_files.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects where projects.id = project_files.project_id
  )
);

-- The change-order billing ledger keeps its same-project guard: a
-- ledger row is only valid when the change order is on the same
-- project as the invoice (FK checks bypass RLS).
drop policy if exists change_order_billings_write_policy on public.change_order_billings;
create policy change_order_billings_write_policy on public.change_order_billings
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.invoices
    join public.projects on projects.id = invoices.project_id
    where invoices.id = change_order_billings.invoice_id
    and exists (
      select 1 from public.change_orders
      where change_orders.id = change_order_billings.change_order_id
        and change_orders.project_id = invoices.project_id
    )
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.invoices
    join public.projects on projects.id = invoices.project_id
    where invoices.id = change_order_billings.invoice_id
    and exists (
      select 1 from public.change_orders
      where change_orders.id = change_order_billings.change_order_id
        and change_orders.project_id = invoices.project_id
    )
  )
);

-- GAP-DISPATCHER-TEAM: membership writes are owner/admin (team.manage)
-- or the provisioning plane; dispatcher keeps membership reads.
drop policy if exists memberships_write_policy on public.organization_memberships;
create policy memberships_write_policy on public.organization_memberships
for all using (
  org_id = (select current_app_org_id())
  and (
    (select current_app_role()) in ('owner', 'admin')
    or (select current_app_is_provisioning())
  )
) with check (
  org_id = (select current_app_org_id())
  and (
    (select current_app_role()) in ('owner', 'admin')
    or (select current_app_is_provisioning())
  )
);

-- GAP-USERS-INSERT-FOREIGN: user creation is provisioning-plane only.
drop policy if exists users_insert_policy on public.users;
create policy users_insert_policy on public.users
for insert with check (
  (select current_app_is_provisioning())
);

-- Same administer breadth on update: self, provisioning, or
-- owner/admin of an organization the target user belongs to (the
-- caller's org), mirroring users_select_policy's org binding. The
-- membership EXISTS is visible to owner/admin sessions through
-- memberships_select_policy; a foreign admin sees no such row.
drop policy if exists users_update_policy on public.users;
create policy users_update_policy on public.users
for update using (
  id = current_app_user_id()
  or (select current_app_is_provisioning())
  or (
    (select current_app_role()) in ('owner', 'admin')
    and exists (
      select 1
      from public.organization_memberships membership
      where membership.user_id = users.id
        and membership.org_id = (select current_app_org_id())
    )
  )
) with check (
  id = current_app_user_id()
  or (select current_app_is_provisioning())
  or (
    (select current_app_role()) in ('owner', 'admin')
    and exists (
      select 1
      from public.organization_memberships membership
      where membership.user_id = users.id
        and membership.org_id = (select current_app_org_id())
    )
  )
);

-- GAP-ESTIMATOR-CREW-MEMBER: align crew write role lists with the
-- service manager set (owner/admin/dispatcher). Definitions are the
-- 20261214040000 / 20261214160000 policies with only the role list
-- narrowed; parent-org EXISTS guards are preserved exactly.
drop policy if exists crew_groups_insert_policy on public.crew_groups;
create policy crew_groups_insert_policy on public.crew_groups
for insert with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and (lead_user_id is null or exists (
    select 1 from public.organization_memberships
    where organization_memberships.user_id = crew_groups.lead_user_id
      and organization_memberships.org_id = (select current_app_org_id())
      and organization_memberships.status = 'active'
  ))
);

drop policy if exists crew_groups_update_policy on public.crew_groups;
create policy crew_groups_update_policy on public.crew_groups
for update using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
) with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and (lead_user_id is null or exists (
    select 1 from public.organization_memberships
    where organization_memberships.user_id = crew_groups.lead_user_id
      and organization_memberships.org_id = (select current_app_org_id())
      and organization_memberships.status = 'active'
  ))
);

drop policy if exists crew_groups_delete_policy on public.crew_groups;
create policy crew_groups_delete_policy on public.crew_groups
for delete using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
);

drop policy if exists crew_group_members_insert_policy on public.crew_group_members;
create policy crew_group_members_insert_policy on public.crew_group_members
for insert with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and exists (
    select 1 from public.crew_groups
    where crew_groups.id = crew_group_members.crew_group_id
      and crew_groups.org_id = (select current_app_org_id())
  )
  and exists (
    select 1 from public.organization_memberships
    where organization_memberships.user_id = crew_group_members.user_id
      and organization_memberships.org_id = (select current_app_org_id())
      and organization_memberships.status = 'active'
  )
);

drop policy if exists crew_group_members_update_policy on public.crew_group_members;
create policy crew_group_members_update_policy on public.crew_group_members
for update using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
) with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and exists (
    select 1 from public.crew_groups
    where crew_groups.id = crew_group_members.crew_group_id
      and crew_groups.org_id = (select current_app_org_id())
  )
  and exists (
    select 1 from public.organization_memberships
    where organization_memberships.user_id = crew_group_members.user_id
      and organization_memberships.org_id = (select current_app_org_id())
      and (crew_group_members.removed_at is not null or organization_memberships.status = 'active')
  )
);

drop policy if exists crew_group_members_delete_policy on public.crew_group_members;
create policy crew_group_members_delete_policy on public.crew_group_members
for delete using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
);

drop policy if exists job_crew_assignments_insert_policy on public.job_crew_assignments;
create policy job_crew_assignments_insert_policy on public.job_crew_assignments
for insert with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and exists (
    select 1 from public.crew_groups
    where crew_groups.id = job_crew_assignments.crew_group_id
      and crew_groups.org_id = (select current_app_org_id())
  )
  and public.app_job_belongs_to_caller_org(job_crew_assignments.job_id)
);

drop policy if exists job_crew_assignments_update_policy on public.job_crew_assignments;
create policy job_crew_assignments_update_policy on public.job_crew_assignments
for update using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
) with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and exists (
    select 1 from public.crew_groups
    where crew_groups.id = job_crew_assignments.crew_group_id
      and crew_groups.org_id = (select current_app_org_id())
  )
  and public.app_job_belongs_to_caller_org(job_crew_assignments.job_id)
);

drop policy if exists job_crew_assignments_delete_policy on public.job_crew_assignments;
create policy job_crew_assignments_delete_policy on public.job_crew_assignments
for delete using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
);

drop policy if exists site_visit_crew_assignments_insert_policy on public.site_visit_crew_assignments;
create policy site_visit_crew_assignments_insert_policy on public.site_visit_crew_assignments
for insert with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and exists (
    select 1 from public.crew_groups
    where crew_groups.id = site_visit_crew_assignments.crew_group_id
      and crew_groups.org_id = (select current_app_org_id())
  )
  and exists (
    select 1 from public.site_visits
    join public.projects on projects.id = site_visits.project_id
    where site_visits.id = site_visit_crew_assignments.site_visit_id
      and projects.org_id = (select current_app_org_id())
  )
);

drop policy if exists site_visit_crew_assignments_update_policy on public.site_visit_crew_assignments;
create policy site_visit_crew_assignments_update_policy on public.site_visit_crew_assignments
for update using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
) with check (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
  and exists (
    select 1 from public.crew_groups
    where crew_groups.id = site_visit_crew_assignments.crew_group_id
      and crew_groups.org_id = (select current_app_org_id())
  )
  and exists (
    select 1 from public.site_visits
    join public.projects on projects.id = site_visits.project_id
    where site_visits.id = site_visit_crew_assignments.site_visit_id
      and projects.org_id = (select current_app_org_id())
  )
);

drop policy if exists site_visit_crew_assignments_delete_policy on public.site_visit_crew_assignments;
create policy site_visit_crew_assignments_delete_policy on public.site_visit_crew_assignments
for delete using (
  org_id = (select current_app_org_id())
  and (current_app_role() in ('owner', 'admin', 'dispatcher'))
);
