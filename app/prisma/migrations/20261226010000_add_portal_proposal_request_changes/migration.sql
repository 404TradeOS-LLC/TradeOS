-- Portal proposal Request changes (dark prep 2026-12-26, unpushed lane).
--
-- Third governed portal response beside accept/decline (DES-10-F7):
-- sent/viewed -> changes_requested with a REQUIRED customer note
-- (1-1000 chars). No signature, no project status change, no email, no
-- money. Staff revise and explicitly resend; resend clears
-- responded_at/change_request_note/changes_requested_at for a fresh
-- response cycle (history stays in the proposal.changes_requested
-- delivery/activity event).
--
-- Dark until PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED=true in BOTH the
-- API and web environments: the API 503s and the web form is hidden
-- while off, so applying this migration alone enables nothing.
--
-- Additive columns + widened status check + replaced portal policies /
-- trigger function. The trigger body is the 20261124185609
-- (signature magic-bytes) version plus the changes_requested branch and
-- pinning of the two new columns for accept/decline. Original
-- migrations are not edited.

alter table proposals add column if not exists change_request_note text;
alter table proposals add column if not exists changes_requested_at timestamptz;

alter table proposals drop constraint if exists proposals_status_check;
alter table proposals add constraint proposals_status_check
  check (status in ('draft', 'sent', 'viewed', 'accepted', 'declined', 'changes_requested', 'rejected')) not valid;
alter table proposals validate constraint proposals_status_check;

drop policy if exists proposals_portal_response_policy on proposals;
create policy proposals_portal_response_policy on proposals
for update using (
  id::text = (select public.current_app_portal_proposal_id())
  and status in ('sent', 'viewed')
  and exists (
    select 1
    from projects
    where projects.id = proposals.project_id
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
) with check (
  id::text = (select public.current_app_portal_proposal_id())
  and status in ('accepted', 'declined', 'changes_requested')
  and (status <> 'accepted' or (signer_name is not null and signature_data_url is not null and signed_at is not null))
  and (status <> 'changes_requested' or (change_request_note is not null and btrim(change_request_note) <> '' and changes_requested_at is not null))
  and exists (
    select 1
    from projects
    where projects.id = proposals.project_id
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
);

create or replace function public.enforce_customer_portal_proposal_response() returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if public.current_app_role() = 'portal_customer' then
    if old.id <> new.id
      or old.project_id <> new.project_id
      or old.estimate_id is distinct from new.estimate_id
      or old.company_name is distinct from new.company_name
      or old.show_line_item_detail <> new.show_line_item_detail
      or old.scope_of_work is distinct from new.scope_of_work
      or old.assumptions is distinct from new.assumptions
      or old.exclusions is distinct from new.exclusions
      or old.timeline is distinct from new.timeline
      or old.price_low is distinct from new.price_low
      or old.price_high is distinct from new.price_high
      or old.final_price is distinct from new.final_price
      or old.payment_schedule_json is distinct from new.payment_schedule_json
      or old.pdf_url is distinct from new.pdf_url
      or old.terms_and_conditions is distinct from new.terms_and_conditions
      or old.sent_at is distinct from new.sent_at
      or old.viewed_at is distinct from new.viewed_at
      or old.idempotency_key is distinct from new.idempotency_key
      or old.idempotency_hash is distinct from new.idempotency_hash
      or old.created_at <> new.created_at
      or old.status not in ('sent', 'viewed')
      or new.status not in ('accepted', 'declined', 'changes_requested')
      or old.responded_at is not null
      or new.responded_at is null
      or old.change_request_note is not null
      or old.changes_requested_at is not null
      or (new.status = 'accepted' and (
        new.signer_name is null
        or btrim(new.signer_name) = ''
        or new.signer_email is null
        or btrim(new.signer_email) = ''
        or new.signature_data_url is null
        or new.signature_data_url !~ '^data:image/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$'
        or not public.is_valid_signature_image(new.signature_data_url)
        or new.signed_at is null
        or new.declined_reason is not null
        or new.change_request_note is not null
        or new.changes_requested_at is not null
      ))
      or (new.status = 'declined' and (
        new.signer_name is not null
        or new.signer_email is not null
        or new.signature_data_url is not null
        or new.signature_ip_reported is not null
        or new.signature_user_agent_reported is not null
        or new.signed_at is not null
        or new.change_request_note is not null
        or new.changes_requested_at is not null
        or (new.declined_reason is not null and char_length(new.declined_reason) > 500)
      ))
      or (new.status = 'changes_requested' and (
        new.signer_name is not null
        or new.signer_email is not null
        or new.signature_data_url is not null
        or new.signature_ip_reported is not null
        or new.signature_user_agent_reported is not null
        or new.signed_at is not null
        or new.declined_reason is not null
        or new.change_request_note is null
        or btrim(new.change_request_note) = ''
        or char_length(new.change_request_note) > 1000
        or new.changes_requested_at is null
      ))
    then
      raise exception 'Customer portal proposal response may only record the governed accept, decline, or request-changes of the sent proposal';
    end if;
  end if;
  return new;
end;
$function$;

drop policy if exists proposal_deliveries_portal_response_policy on proposal_deliveries;
create policy proposal_deliveries_portal_response_policy on proposal_deliveries
for insert with check (
  org_id = (select public.current_app_org_id())
  and event_type in ('proposal.accepted', 'proposal.declined', 'proposal.changes_requested')
  and delivery_channel = 'portal'
  and actor_user_id is null
  and proposal_id::text = (select public.current_app_portal_proposal_id())
  and exists (
    select 1
    from proposals
    join projects on projects.id = proposals.project_id
    where proposals.id = proposal_deliveries.proposal_id
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
);

drop policy if exists activity_events_portal_proposal_response_policy on activity_events;
create policy activity_events_portal_proposal_response_policy on activity_events
for insert with check (
  org_id = (select public.current_app_org_id())
  and event_type in ('proposal.accepted', 'proposal.declined', 'proposal.changes_requested')
  and actor_user_id is null
  and entity_type = 'project'
  and entity_id = (
    select proposals.project_id
    from proposals
    join projects on projects.id = proposals.project_id
    where proposals.id::text = (select public.current_app_portal_proposal_id())
      and projects.org_id = (select public.current_app_org_id())
      and projects.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
);
