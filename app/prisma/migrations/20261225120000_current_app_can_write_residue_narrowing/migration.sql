-- current_app_can_write() residue narrowing, Option 1 (Billy approved
-- Dec 21, 2026; analysis in the Dec 21 lane report). Policy-only: no
-- table, column or row is created, altered or deleted, and forced RLS
-- is untouched. Tenant-scope shapes (org_id / parent EXISTS) are
-- preserved exactly; only role predicates narrow, except Bucket D
-- where one FOR ALL policy becomes per-action policies (matrix
-- inventory updated in the same change).
--
-- Dec 19 Lane 3 (20261219070000) moved the 13 highest-risk tables to
-- current_app_can_write_operations() and deliberately left the shared
-- helper alone. The residue was 28 effective policies / 27 tables
-- still riding current_app_can_write() (owner/admin/estimator/
-- dispatcher/technician), including child tables of narrowed parents
-- (change_order_line_items, proposal_selections/allowances,
-- proposal/invoice deliveries, contract_events), feature_flags
-- (technician-flippable at the DB layer), and
-- customer_portal_sessions select+insert. Cross-tenant isolation was
-- never the exposure -- every policy also binds org scope -- this is
-- intra-org privilege-escalation defense-in-depth behind app RBAC,
-- landed before any outside technician account exists.
--
-- Buckets (role sets are the analysis Option 1 sets):
--   A operations writer (owner/admin/dispatcher/estimator) via
--     current_app_can_write_operations(): commercial/CRM children and
--     surfaces whose app gates are crm.write / billing.write /
--     documents.manage. attachments verified: no web field-photo
--     caller rides this table (field photos are project_files,
--     already operations since Dec 19; the intelligence attachments
--     API has no web caller), so technician loses only an API path
--     documents.manage already refuses.
--   B costbook manage (owner/admin) via
--     current_app_can_manage_costbook(): dispatcher/estimator are
--     costbook.read-only in app RBAC (supplier create/update/delete
--     require costbook.manage, cost-item writes costbook.write,
--     both owner/admin-only), and Davis-Bacon sync runs on the
--     background admin plane, so DB narrowing is behavior-neutral.
--   C explicit owner/admin (feature_flags; controller requires org
--     admin) and operations for portal-session staff clauses
--     (matching the existing revoke policy).
--   D action splits keeping technician field writes: comments and
--     activity_events insert, per-user recent_items/saved_views,
--     org-inbox notifications (see per-table notes).
-- The helper current_app_can_write() itself is NOT redefined:
-- Bucket D inserts and notifications update still ride it, exactly
-- the legitimate technician writes Dec 19 preserved.


-- Bucket A: operations writer (owner/admin/dispatcher/estimator).

drop policy if exists change_order_line_items_write_policy on public.change_order_line_items;
create policy change_order_line_items_write_policy on public.change_order_line_items
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.change_orders
    join public.projects on projects.id = change_orders.project_id
    where change_orders.id = change_order_line_items.change_order_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.change_orders
    join public.projects on projects.id = change_orders.project_id
    where change_orders.id = change_order_line_items.change_order_id
  )
);

drop policy if exists proposal_selections_write_policy on public.proposal_selections;
create policy proposal_selections_write_policy on public.proposal_selections
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists proposal_allowances_write_policy on public.proposal_allowances;
create policy proposal_allowances_write_policy on public.proposal_allowances
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists proposal_deliveries_write_policy on public.proposal_deliveries;
create policy proposal_deliveries_write_policy on public.proposal_deliveries
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists invoice_deliveries_write_policy on public.invoice_deliveries;
create policy invoice_deliveries_write_policy on public.invoice_deliveries
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists contract_events_write_policy on public.contract_events;
create policy contract_events_write_policy on public.contract_events
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists service_addresses_write_policy on public.service_addresses;
create policy service_addresses_write_policy on public.service_addresses
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists service_agreements_write_policy on public.service_agreements;
create policy service_agreements_write_policy on public.service_agreements
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists customer_equipment_write_policy on public.customer_equipment;
create policy customer_equipment_write_policy on public.customer_equipment
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists tags_write_policy on public.tags;
create policy tags_write_policy on public.tags
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists tag_assignments_write_policy on public.tag_assignments;
create policy tag_assignments_write_policy on public.tag_assignments
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

drop policy if exists attachments_write_policy on public.attachments;
create policy attachments_write_policy on public.attachments
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_write_operations())
);

-- project_tasks: the 20261027120000 alter already excluded technician
-- from this broad policy (can_write AND role <> 'technician' is exactly
-- the operations set), so this replacement is semantic-preserving
-- cleanup; the assigned-technician UPDATE carve-out is untouched and
-- remains the only technician write path on this table.
drop policy if exists project_tasks_write_policy on public.project_tasks;
create policy project_tasks_write_policy on public.project_tasks
for all using (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects p where p.id = project_tasks.project_id
  )
) with check (
  public.current_app_can_write_operations() and exists (
    select 1 from public.projects p where p.id = project_tasks.project_id
  )
);


-- Bucket B: costbook manage (owner/admin). Dispatcher and legacy
-- estimator are costbook.read-only in app RBAC, so they leave too.

drop policy if exists suppliers_write_policy on public.suppliers;
create policy suppliers_write_policy on public.suppliers
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
);

drop policy if exists subcontractors_write_policy on public.subcontractors;
create policy subcontractors_write_policy on public.subcontractors
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
);

drop policy if exists regions_write_policy on public.regions;
create policy regions_write_policy on public.regions
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
);

drop policy if exists cost_items_write_policy on public.cost_items;
create policy cost_items_write_policy on public.cost_items
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
);

drop policy if exists davis_bacon_determinations_write_policy on public.davis_bacon_determinations;
create policy davis_bacon_determinations_write_policy on public.davis_bacon_determinations
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
);

drop policy if exists davis_bacon_rates_write_policy on public.davis_bacon_rates;
create policy davis_bacon_rates_write_policy on public.davis_bacon_rates
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_manage_costbook())
);


-- Bucket C: admin-adjacent surfaces.
-- feature_flags: controller already requires org admin
-- (requireOrgAdmin); spell owner/admin out instead of can_administer
-- (which would admit dispatcher).
drop policy if exists feature_flags_write_policy on public.feature_flags;
create policy feature_flags_write_policy on public.feature_flags
for all using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
);

-- customer_portal_sessions: staff clause narrows to the operations
-- set (matching the existing revoke policy and the access-token
-- write policy); the session-hash lookup clause and the
-- token-redemption insert clause are preserved exactly, so portal
-- resolve/redeem flows are unchanged. Technician can no longer read
-- session rows or mint sessions at the DB layer.
drop policy if exists customer_portal_sessions_lookup_policy on public.customer_portal_sessions;
create policy customer_portal_sessions_lookup_policy on public.customer_portal_sessions
for select using (
  session_hash = (select public.current_app_portal_session_hash())
  or (
    org_id = (select public.current_app_org_id())
    and (select public.current_app_can_write_operations())
  )
);

drop policy if exists customer_portal_sessions_write_policy on public.customer_portal_sessions;
create policy customer_portal_sessions_write_policy on public.customer_portal_sessions
for insert with check (
  (
    org_id = (select public.current_app_org_id())
    and (select public.current_app_can_write_operations())
  )
  or (
    org_id = (select public.current_app_org_id())
    and customer_id = (
      select access_token.customer_id
      from public.customer_portal_access_tokens access_token
      where access_token.id = access_token_id
        and access_token.token_hash = (select public.current_app_portal_lookup_hash())
    )
  )
);

-- Bucket D: action splits that keep legitimate technician field writes.
-- comments: insert stays can_write (notes.write includes technician;
-- every app caller stamps author_user_id = session user). Update and
-- delete require the author or an operations writer, so a technician
-- can no longer rewrite or delete another member's note. Legacy rows
-- with author_user_id null are operations-only for update/delete.
drop policy if exists comments_write_policy on public.comments;
create policy comments_insert_policy on public.comments
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
);
create policy comments_update_policy on public.comments
for update using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
  and (
    author_user_id = (select public.current_app_user_id())
    or (select public.current_app_can_write_operations())
  )
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
  and (
    author_user_id = (select public.current_app_user_id())
    or (select public.current_app_can_write_operations())
  )
);
create policy comments_delete_policy on public.comments
for delete using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
  and (
    author_user_id = (select public.current_app_user_id())
    or (select public.current_app_can_write_operations())
  )
);

-- activity_events: append-only below owner/admin. Insert stays
-- can_write (field actions emit events under the actor's session;
-- actor_user_id is deliberately not bound to the session user because
-- system/background emitters record other actors and null actors).
-- The separate portal insert policies are untouched.
drop policy if exists activity_events_write_policy on public.activity_events;
create policy activity_events_insert_policy on public.activity_events
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
);
create policy activity_events_update_policy on public.activity_events
for update using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
);
create policy activity_events_delete_policy on public.activity_events
for delete using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
);

-- recent_items: per-user rows; write binds to the session user.
-- can_write is retained so viewer (no write permission) does not gain
-- a write path it does not have today.
drop policy if exists recent_items_write_policy on public.recent_items;
create policy recent_items_write_policy on public.recent_items
for all using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
  and user_id = (select public.current_app_user_id())
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
  and user_id = (select public.current_app_user_id())
);

-- saved_views: insert binds created_by_user_id to the session user
-- (the controller stamps it from auth); update/delete require the
-- creator (still can_write, so viewer gains nothing) or an operations
-- writer managing shared views. Legacy null-creator rows are
-- operations-only for update/delete.
drop policy if exists saved_views_write_policy on public.saved_views;
create policy saved_views_insert_policy on public.saved_views
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
  and created_by_user_id = (select public.current_app_user_id())
);
create policy saved_views_update_policy on public.saved_views
for update using (
  org_id = (select public.current_app_org_id())
  and (
    (
      (select public.current_app_can_write())
      and created_by_user_id = (select public.current_app_user_id())
    )
    or (select public.current_app_can_write_operations())
  )
) with check (
  org_id = (select public.current_app_org_id())
  and (
    (
      (select public.current_app_can_write())
      and created_by_user_id = (select public.current_app_user_id())
    )
    or (select public.current_app_can_write_operations())
  )
);
create policy saved_views_delete_policy on public.saved_views
for delete using (
  org_id = (select public.current_app_org_id())
  and (
    (
      (select public.current_app_can_write())
      and created_by_user_id = (select public.current_app_user_id())
    )
    or (select public.current_app_can_write_operations())
  )
);

-- notifications: there is no recipient column (org-wide inbox;
-- created_by_user_id is the creator, read_at/archived_at are shared
-- state), so a recipient binding is not available. Insert binds the
-- creator to the session user unless operations (background/system
-- emitters run as admin, inside operations); update stays can_write
-- so any writer role can mark the shared inbox read/archived (RLS
-- cannot column-restrict that update to read_at/archived_at -- a
-- recorded residual); delete narrows to operations.
drop policy if exists notifications_write_policy on public.notifications;
create policy notifications_insert_policy on public.notifications
for insert with check (
  org_id = (select public.current_app_org_id())
  and (
    (
      (select public.current_app_can_write())
      and created_by_user_id = (select public.current_app_user_id())
    )
    or (select public.current_app_can_write_operations())
  )
);
create policy notifications_update_policy on public.notifications
for update using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write())
);
create policy notifications_delete_policy on public.notifications
for delete using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write_operations())
);

-- supplier_price_updates: insert-only review queue. The analysis
-- left this as-is or operations; operations is chosen so technician
-- leaves the enqueue path while the documented estimator enqueue
-- intent is preserved. Review UPDATE (can_administer) is untouched.
drop policy if exists supplier_price_updates_insert_policy on public.supplier_price_updates;
create policy supplier_price_updates_insert_policy on public.supplier_price_updates
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_write_operations())
);
