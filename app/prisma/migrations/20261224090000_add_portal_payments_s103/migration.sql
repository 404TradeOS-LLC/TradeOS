-- S103 portal online payments, SANDBOX slices (design approved 2026-12-21).
-- Additive only. LIVEMODE FENCE: org_payment_accounts.livemode defaults
-- false and the application refuses to enable portal payments in
-- production or with a live-mode key; live activation remains Billy's
-- explicit word + the design §13 ten-box checklist (incl. LLC/EIN).
-- billing_milestone_id is a plain uuid with NO foreign key until S102
-- BillingPlan/BillingMilestone lands on main; S103 collects against the
-- invoice balance and does not duplicate S102 schedule math. Add the FK
-- in the S102/S103 integration migration once both are on main.

create table if not exists org_payment_accounts (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null unique references organizations(id) on delete cascade,
  provider            text not null default 'stripe_connect',
  provider_account_id text not null,
  onboarding_status   text not null default 'not_started'
    check (onboarding_status in ('not_started','pending','complete','restricted','disabled')),
  charges_enabled     boolean not null default false,
  payouts_enabled     boolean not null default false,
  requirements_due    jsonb,
  livemode            boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (provider, provider_account_id)
);

create table if not exists portal_payment_attempts (
  id                   uuid primary key default gen_random_uuid(),
  org_id               uuid not null references organizations(id) on delete cascade,
  invoice_id           uuid not null references invoices(id) on delete cascade,
  billing_milestone_id uuid,
  customer_id          uuid not null references customers(id) on delete cascade,
  amount_cents         bigint not null check (amount_cents > 0),
  currency             text not null default 'usd' check (currency = 'usd'),
  status               text not null default 'created'
    check (status in ('created','checkout_open','processing','succeeded','failed','expired','canceled','refunded','partially_refunded')),
  checkout_session_id  text unique,
  payment_intent_id    text unique,
  charge_id            text,
  payment_id           uuid unique,
  method_type          text,
  failure_code         text,
  expires_at           timestamptz not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists idx_portal_payment_attempts_org_invoice_status
  on portal_payment_attempts(org_id, invoice_id, status);
-- One active (collectable) attempt per invoice, enforced structurally.
create unique index if not exists uq_portal_payment_attempts_one_active_per_invoice
  on portal_payment_attempts(invoice_id)
  where status in ('created','checkout_open','processing');

create table if not exists payment_refunds (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references organizations(id) on delete cascade,
  payment_id         uuid not null references payments(id) on delete cascade,
  attempt_id         uuid not null references portal_payment_attempts(id) on delete cascade,
  amount_cents       bigint not null check (amount_cents > 0),
  reason             text not null,
  status             text not null default 'pending'
    check (status in ('pending','succeeded','failed')),
  provider_refund_id text unique,
  initiated_by       text not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists idx_payment_refunds_org_payment
  on payment_refunds(org_id, payment_id);

-- Exactly-once provider linkage on the existing ledger (null = manual).
alter table payments add column if not exists attempt_id uuid
  references portal_payment_attempts(id) on delete set null;
alter table payments add column if not exists provider_charge_id text;
create unique index if not exists uq_payments_attempt_id
  on payments(attempt_id) where attempt_id is not null;
create unique index if not exists uq_payments_provider_charge_id
  on payments(provider_charge_id) where provider_charge_id is not null;

-- Connect webhook events share the dedupe table with the billing endpoint,
-- distinguished by endpoint; livemode/outcome recorded for the mode fence
-- and replay/repair. Existing rows are billing-endpoint events.
alter table stripe_webhook_events add column if not exists endpoint text not null default 'billing';
alter table stripe_webhook_events add column if not exists livemode boolean;
alter table stripe_webhook_events add column if not exists outcome text;

-- Forced RLS, mirroring organization_billing / portal-session shapes.
-- Webhook writes run with app.role='owner' + session_source
-- 'stripe_connect_webhook' scoped to the resolved org (billing precedent),
-- so can_administer covers them; portal sessions get own-customer attempt
-- access only and no refund/account writes.
-- Webhook org resolution: the Connect webhook must map the connected
-- account id to an org before any org session exists (metadata alone is
-- never trusted for tenancy). This narrow lookup plane can only SELECT
-- org_payment_accounts; the handler then re-enters an org-scoped session
-- and cross-checks attempt/metadata before writing anything.
create or replace function public.current_app_session_source() returns text
language sql stable
as $function$
  select nullif(current_setting('app.session_source', true), '')
$function$;
alter function public.current_app_session_source() set search_path = '';

alter table org_payment_accounts enable row level security;
alter table org_payment_accounts force row level security;
create policy org_payment_accounts_select_policy on org_payment_accounts
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) is distinct from 'portal_customer'
);
-- Portal eligibility reads charges_enabled server-side for its own org;
-- the provider account id is not a secret and no other org is visible.
create policy org_payment_accounts_portal_select_policy on org_payment_accounts
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
);
create policy org_payment_accounts_webhook_lookup_policy on org_payment_accounts
for select using (
  (select public.current_app_session_source()) = 'stripe_connect_webhook_lookup'
);
create policy org_payment_accounts_write_policy on org_payment_accounts
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_administer())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_administer())
);

alter table portal_payment_attempts enable row level security;
alter table portal_payment_attempts force row level security;
create policy portal_payment_attempts_staff_select_policy on portal_payment_attempts
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) is distinct from 'portal_customer'
);
create policy portal_payment_attempts_portal_select_policy on portal_payment_attempts
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and customer_id = (select public.current_app_portal_customer_id())::uuid
);
create policy portal_payment_attempts_portal_insert_policy on portal_payment_attempts
for insert with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and customer_id = (select public.current_app_portal_customer_id())::uuid
  -- Only the initial state, with no provider linkage: a portal session
  -- can never insert an attempt that already looks paid/processing.
  and status = 'created'
  and checkout_session_id is null
  and payment_intent_id is null
  and charge_id is null
  and payment_id is null
);
create policy portal_payment_attempts_portal_update_policy on portal_payment_attempts
for update using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and customer_id = (select public.current_app_portal_customer_id())::uuid
  -- Source-state fence: terminal/settled attempts are immutable to the
  -- portal; only open attempts may move (expire/cancel/fail/open).
  and status in ('created','checkout_open')
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and customer_id = (select public.current_app_portal_customer_id())::uuid
  -- A portal session can never mark its own attempt paid; only the
  -- verified webhook (administer plane) reaches processing/succeeded.
  and status in ('created','checkout_open','expired','canceled','failed')
);
create policy portal_payment_attempts_admin_write_policy on portal_payment_attempts
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_administer())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_administer())
);

alter table payment_refunds enable row level security;
alter table payment_refunds force row level security;
create policy payment_refunds_select_policy on payment_refunds
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) is distinct from 'portal_customer'
);
-- Portal balance math must see succeeded refunds on its own invoices
-- (a refunded invoice reopens and must be repayable through the
-- portal). Read-only and customer-scoped through payment->invoice->
-- project; refund writes stay admin-plane only below.
create policy payment_refunds_portal_select_policy on payment_refunds
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) = 'portal_customer'
  and exists (
    select 1
    from payments p
    join invoices i on i.id = p.invoice_id
    join projects pr on pr.id = i.project_id
    where p.id = payment_refunds.payment_id
      and pr.org_id = payment_refunds.org_id
      and pr.customer_id = (select public.current_app_portal_customer_id())::uuid
  )
);
create policy payment_refunds_write_policy on payment_refunds
for all using (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_administer())
) with check (
  org_id = (select public.current_app_org_id()) and (select public.current_app_can_administer())
);

-- Quarantine outcome update on the webhook journal: the Connect
-- webhook runs org-scoped with app.role='owner' (can_administer) and
-- session_source 'stripe_connect_webhook'; without an UPDATE policy
-- the quarantine statement silently touched zero rows under forced
-- RLS and rejected events stayed marked 'processed'.
create policy stripe_webhook_events_connect_update_policy on stripe_webhook_events
for update using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_administer())
  and (select public.current_app_session_source()) = 'stripe_connect_webhook'
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_can_administer())
  and (select public.current_app_session_source()) = 'stripe_connect_webhook'
);
