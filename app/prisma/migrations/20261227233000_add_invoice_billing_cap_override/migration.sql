-- Cumulative billing-cap override record (audit finding 10, Dec 27 2026).
-- Progress + full invoices priced from one estimate/contract could bill
-- 150-200% of the agreed price: approved change orders were capped per
-- change order, the base amount was not capped at all. InvoicesService now
-- caps cumulative non-voided invoicing at estimate/contract + approved
-- change orders; billing past the cap requires an explicit override, and
-- these columns are that record on the invoice itself: who authorized it,
-- why, which basis governed, and the server-derived cap / prior-billed /
-- overage amounts in integer cents.
--
-- Additive nullable columns only: legacy rows stay NULL (billed before the
-- cap existed, or within it), no backfill, no index, no RLS change (the
-- existing invoices policies cover the new columns). Writers are
-- InvoicesService.create/update; readers are the invoice DTO and the
-- invoice.billing_cap_override delivery/activity event. /ready guards
-- invoices.billing_cap_override_reason so a database behind this migration
-- reports not_ready instead of 500ing invoice reads.
ALTER TABLE invoices ADD COLUMN billing_cap_override_reason text;
ALTER TABLE invoices ADD COLUMN billing_cap_override_actor_user_id text;
ALTER TABLE invoices ADD COLUMN billing_cap_override_basis_kind text;
ALTER TABLE invoices ADD COLUMN billing_cap_override_cap_cents bigint;
ALTER TABLE invoices ADD COLUMN billing_cap_override_prior_billed_cents bigint;
ALTER TABLE invoices ADD COLUMN billing_cap_override_overage_cents bigint;
ALTER TABLE invoices ADD COLUMN billing_cap_override_at timestamptz;

-- The record is all-or-nothing: a reason without amounts (or amounts
-- without a reason) would be an override nobody can audit.
ALTER TABLE invoices ADD CONSTRAINT invoices_billing_cap_override_complete CHECK (
  (billing_cap_override_reason IS NULL
    AND billing_cap_override_basis_kind IS NULL
    AND billing_cap_override_cap_cents IS NULL
    AND billing_cap_override_prior_billed_cents IS NULL
    AND billing_cap_override_overage_cents IS NULL
    AND billing_cap_override_at IS NULL)
  OR
  (billing_cap_override_reason IS NOT NULL
    AND billing_cap_override_basis_kind IS NOT NULL
    AND billing_cap_override_cap_cents IS NOT NULL
    AND billing_cap_override_prior_billed_cents IS NOT NULL
    AND billing_cap_override_overage_cents IS NOT NULL
    AND billing_cap_override_overage_cents > 0
    AND billing_cap_override_at IS NOT NULL)
);
