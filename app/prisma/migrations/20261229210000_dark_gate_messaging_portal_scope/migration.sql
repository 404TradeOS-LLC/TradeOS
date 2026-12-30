-- Dark-gate A1/A2 clearance (late-bot audit Tier 1 #1/#2, #1738;
-- packet: dark-gate-list-dec29.md Gate A). Project messaging stays
-- DARK (PROJECT_MESSAGING_ENABLED default OFF); this migration only
-- removes the two defects that block enablement. Policy-only: no
-- table, column, or row is created, altered, or deleted.
--
-- A1 (P1, cross-customer leak): the portal restrictive SELECT policy
-- scoped history to the project's CURRENT customer, so relinking a
-- project to a new customer exposed the previous customer's thread
-- to the new one. Portal visibility now binds to the customer the
-- message was exchanged with (project_messages.customer_id, stamped
-- at send time by both send paths) AND the project still being
-- linked to that customer. Pre-relink history is therefore invisible
-- to the new customer; the previous customer keeps no access either
-- (the project is no longer theirs — unchanged from the app layer);
-- staff org scope is untouched. The portal read-stamp UPDATE policy
-- gets the same binding, and the staff INSERT policy no longer
-- admits a NULL customer_id (an unbound message could never be
-- portal-visible; the service already refuses customer-less sends).
--
-- A2 (P1, broken portal send): the portal send path records a
-- 'project.message_received' activity event, but activity_events
-- insert requires current_app_can_write(), which excludes
-- portal_customer — every customer message would error once the
-- flag flips. A narrow portal insert policy (same shape as the
-- proposal-response precedent, 20261226010000) admits exactly that
-- event: own org, own-customer project, no actor user, nothing
-- else. current_app_can_write() is NOT widened.

-- A1: portal reads bind to the exchanged-with customer.
drop policy if exists project_messages_customer_portal_scope_policy on public.project_messages;
create policy project_messages_customer_portal_scope_policy on public.project_messages
as restrictive for select using (
  (select public.current_app_role()) is distinct from 'portal_customer'
  or (
    project_messages.customer_id = (select public.current_app_portal_customer_id())::uuid
    and exists (
      select 1 from public.projects
      where projects.id = project_messages.project_id
        and projects.org_id = (select public.current_app_org_id())
        and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
    )
  )
);

-- A1: portal read stamps get the same exchanged-with binding.
drop policy if exists project_messages_portal_update_policy on public.project_messages;
create policy project_messages_portal_update_policy on public.project_messages
for update using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and project_messages.customer_id = (select public.current_app_portal_customer_id())::uuid
  and exists (
    select 1 from public.projects
    where projects.id = project_messages.project_id
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
) with check (
  org_id = (select public.current_app_org_id())
);

-- A1: staff sends must name the project's customer (no unbound rows).
drop policy if exists project_messages_staff_insert_policy on public.project_messages;
create policy project_messages_staff_insert_policy on public.project_messages
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin', 'estimator', 'dispatcher')
  and author_kind = 'staff'
  and author_user_id = (select public.current_app_user_id())
  and exists (
    select 1 from public.projects
    where projects.id = project_messages.project_id
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = project_messages.customer_id
  )
);

-- A2: narrow portal activity insert for the message-received event.
drop policy if exists activity_events_portal_project_message_policy on public.activity_events;
create policy activity_events_portal_project_message_policy on public.activity_events
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and event_type = 'project.message_received'
  and actor_user_id is null
  and entity_type = 'project'
  and exists (
    select 1 from public.projects
    where projects.id = activity_events.entity_id
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
);

-- A1 follow-on (exposed by the policy-matrix behavioral promotion):
-- customer_id / author_user_id are ON DELETE SET NULL, but the
-- append-only trigger rejected ANY change to them, so deleting a
-- customer (or staff user) who had messages failed outright. Allow
-- exactly the FK nulling transitions; every other column change
-- still raises. A nulled customer_id is portal-invisible under the
-- A1 binding above, so history cannot leak through deletion either.
create or replace function public.project_messages_read_stamp_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.org_id is distinct from old.org_id
    or new.project_id is distinct from old.project_id
    or (new.customer_id is distinct from old.customer_id and new.customer_id is not null)
    or new.author_kind is distinct from old.author_kind
    or (new.author_user_id is distinct from old.author_user_id and new.author_user_id is not null)
    or new.author_name is distinct from old.author_name
    or new.body is distinct from old.body
    or new.created_at is distinct from old.created_at then
    raise exception 'project_messages are append-only; only read stamps may change';
  end if;
  return new;
end;
$$;
