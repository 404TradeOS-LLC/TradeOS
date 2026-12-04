-- Stated-total estimate path (fix-list item 17, part 2; design doc
-- `docs/athena/roadmap/stated-total-estimate-design.md` §8): one column
-- marks how an estimate was priced (`catalog` | `stated-total` |
-- `mixed`, default `catalog`); a second column stores the
-- contractor-stated total anchor. The anchor is stored, not derived:
-- the §3 variance gate at finalize time compares the stated total
-- against the line sum, and the line sum alone cannot supply it (the
-- lines sum to themselves). No new table, no RLS change — the columns
-- ride the estimates table's existing forced RLS and org scoping.
ALTER TABLE public.estimates ADD COLUMN pricing_basis text NOT NULL DEFAULT 'catalog';
ALTER TABLE public.estimates ADD COLUMN stated_total numeric(14,2);
