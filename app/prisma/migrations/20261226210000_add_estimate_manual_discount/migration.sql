-- Manual contractor-entered discount / stated total (Lane A, Dec 26
-- 2026): fixed dollars off the pre-tax sell price, customer-labelled
-- "Discount", plus the contractor's desired pre-tax total anchor the
-- discount was derived from. Additive columns only, defaults keep
-- every existing estimate byte-identical in behavior (discount 0, no
-- anchor). No new table, no RLS change — the columns ride the
-- estimates table's existing forced RLS and org scoping. Entry is
-- dark behind ESTIMATE_MANUAL_DISCOUNT_ENABLED (default OFF in code),
-- so applying this migration enables nothing by itself. The CHECK
-- constraints are defense in depth behind the service guards
-- (finite, non-negative, Decimal(14,2)-bounded; over-discount vs the
-- live sell price is a service refusal, not expressible here).
ALTER TABLE public.estimates ADD COLUMN discount_amount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.estimates ADD COLUMN manual_stated_total numeric(14,2);
ALTER TABLE public.estimates ADD CONSTRAINT estimates_discount_amount_nonnegative CHECK (discount_amount >= 0);
ALTER TABLE public.estimates ADD CONSTRAINT estimates_manual_stated_total_nonnegative CHECK (manual_stated_total IS NULL OR manual_stated_total >= 0);
