-- S103 disputes (design approved 2026-12-26, SANDBOX ONLY, dark).
-- Additive only. LIVEMODE FENCE STAYS OFF: livemode is constrained false;
-- the application still refuses portal payments in production / with a
-- live key. Live activation remains Billy's explicit word + design §13.
--
-- Embedded design calls encoded here:
--   * owner/admin card + banner  -> staff read is owner/admin only (RLS).
--   * Stripe link-out for evidence -> no evidence columns; TradeOS stores
--     only the dispute facts needed to show amount/reason/deadline/status.
--   * portal silent while open   -> NO portal_customer policy at all:
--     a portal session cannot select dispute rows, and the service hides
--     online payment eligibility while a dispute is open.
--   * gated re-request, never auto-send -> re_requested_at/by record the
--     explicit owner/admin confirmation; nothing here sends email.

create table if not exists payment_disputes (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references organizations(id) on delete cascade,
  invoice_id          uuid not null references invoices(id) on delete cascade,
  attempt_id          uuid not null references portal_payment_attempts(id) on delete cascade,
  payment_id          uuid references payments(id) on delete set null,
  provider_dispute_id text not null unique,
  provider_charge_id  text,
  amount_cents        bigint not null check (amount_cents > 0),
  currency            text not null default 'usd' check (currency = 'usd'),
  reason              text,
  status              text not null
    check (status in ('warning_needs_response','warning_under_review',
                      'warning_closed','needs_response','under_review',
                      'charge_refunded','won','lost')),
  evidence_due_by     timestamptz,
  is_charge_refundable boolean,
  livemode            boolean not null default false check (livemode = false),
  opened_at           timestamptz not null default now(),
  closed_at           timestamptz,
  re_requested_at     timestamptz,
  re_requested_by     text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists idx_payment_disputes_org_invoice_status
  on payment_disputes(org_id, invoice_id, status);
create index if not exists idx_payment_disputes_attempt
  on payment_disputes(attempt_id);

alter table payment_disputes enable row level security;
alter table payment_disputes force row level security;
-- Owner/admin read only. Dispatcher/estimator/technician and (crucially)
-- portal_customer sessions get no rows: the portal stays silent.
create policy payment_disputes_owner_admin_select_policy on payment_disputes
for select using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
);
-- Writes: the Connect webhook runs org-scoped with app.role='owner'
-- (can_administer) exactly like portal_payment_attempts/payment_refunds;
-- the gated re-request stamp is an owner/admin staff write. The API
-- layer additionally restricts both dispute endpoints to owner/admin.
create policy payment_disputes_write_policy on payment_disputes
for all using (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
) with check (
  org_id = (select public.current_app_org_id())
  and (select public.current_app_role()) in ('owner', 'admin')
);
