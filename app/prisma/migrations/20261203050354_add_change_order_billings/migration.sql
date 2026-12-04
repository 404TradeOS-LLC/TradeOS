-- Option A per-invoice change-order billing ledger (PR #1222, design doc
-- `docs/modules/invoice-change-order-billing-design.md` §3): one row per
-- (invoice, change order) recording how much of the change order that
-- invoice billed. Remaining = approved amount − SUM(billed_amount) over
-- ledger rows joined to non-voided invoices; void releases by exclusion
-- (rows are kept as history, never deleted).
CREATE TABLE public.change_order_billings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id        uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  change_order_id   uuid NOT NULL REFERENCES public.change_orders(id) ON DELETE CASCADE,
  billed_amount     numeric(14,2) NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, change_order_id)
);
CREATE INDEX change_order_billings_change_order_id_idx ON public.change_order_billings (change_order_id);

-- RLS: same project-joined pattern as invoice_line_items. The EXISTS
-- subquery reads invoices through that table's own forced RLS, so a
-- session only ever sees ledger rows for its own organization's invoices.
ALTER TABLE public.change_order_billings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.change_order_billings FORCE ROW LEVEL SECURITY;
CREATE POLICY change_order_billings_select_policy ON public.change_order_billings FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.invoices
    JOIN public.projects ON projects.id = invoices.project_id
    WHERE invoices.id = change_order_billings.invoice_id
  )
);
CREATE POLICY change_order_billings_write_policy ON public.change_order_billings FOR ALL USING (
  current_app_can_write() AND EXISTS (
    SELECT 1 FROM public.invoices
    JOIN public.projects ON projects.id = invoices.project_id
    WHERE invoices.id = change_order_billings.invoice_id
    -- A ledger row is only valid when the change order is on the SAME
    -- project as the invoice. The foreign key alone does not check this
    -- (PostgreSQL FK checks bypass RLS), so without this clause an
    -- own-org invoice paired with a foreign-org change order would pass.
    AND EXISTS (
      SELECT 1 FROM public.change_orders
      WHERE change_orders.id = change_order_billings.change_order_id
        AND change_orders.project_id = invoices.project_id
    )
  )
) WITH CHECK (
  current_app_can_write() AND EXISTS (
    SELECT 1 FROM public.invoices
    JOIN public.projects ON projects.id = invoices.project_id
    WHERE invoices.id = change_order_billings.invoice_id
    AND EXISTS (
      SELECT 1 FROM public.change_orders
      WHERE change_orders.id = change_order_billings.change_order_id
        AND change_orders.project_id = invoices.project_id
    )
  )
);

-- Backfill for pre-guard #1222 invoices: ledger rows only exist for
-- invoices created after this guard lands, so amounts billed by earlier
-- #1222 invoices are invisible to the remaining computation unless
-- backfilled. The only record of them is the invoice line description.
-- A line is attributed ONLY when it is exactly the generated form
-- (`Change order #N — <change order description>`, built by
-- `resolvePricingProposal` in `app/modules/invoices/service.ts`) for a
-- change order on the invoice's own project, AND the invoice is
-- estimate-derived (`estimate_id IS NOT NULL` — generated lines exist only
-- on estimate-derived invoices; manual invoices carry caller-supplied
-- lines). A hand-typed manual line that merely looks like a change-order
-- line is left unattributed and never blocks the migration: it is counted
-- and reported with RAISE NOTICE in the deploy log instead of raising.
-- Voided invoices are excluded — void releases, so their amounts must not
-- count as billed. Exact equality is injective per project (co_number is
-- unique per project), so one line attributes to at most one change order.
--
-- Forced RLS note: this backfill runs inside `prisma migrate deploy` as the
-- elevated migration role (the `postgres` superuser in
-- `app/scripts/test-integration-db.sh`; `DATABASE_ADMIN_URL` on deploy),
-- which bypasses row-level security — `current_app_can_write()` is false
-- with no app session (no `app.role` is set), so the backfill does NOT pass
-- on the write policy's own terms and must not be read as doing so. Same
-- shape as merged migration `20261109220000`, which INSERTs into
-- `codes_authority`/`codes_jurisdiction`/`codes_source` after FORCE ROW
-- LEVEL SECURITY in the same file with no session context. A live
-- migration run as a restricted nosuperuser role is CI's job (no Docker
-- locally); see the PR body for the full evidence chain.
DO $$
DECLARE
  skipped integer;
BEGIN
  INSERT INTO public.change_order_billings (id, invoice_id, change_order_id, billed_amount, created_at)
  SELECT gen_random_uuid(), i.id, co.id, ili.line_total, i.created_at
  FROM public.invoice_line_items ili
  JOIN public.invoices i ON i.id = ili.invoice_id
  JOIN public.change_orders co
    ON co.project_id = i.project_id
   AND ili.description = 'Change order #' || co.co_number::text || ' — ' || co.description
  WHERE i.status <> 'void'
    AND i.estimate_id IS NOT NULL
  ON CONFLICT (invoice_id, change_order_id) DO NOTHING;

  SELECT count(*) INTO skipped
  FROM public.invoice_line_items ili
  JOIN public.invoices i ON i.id = ili.invoice_id
  WHERE i.status <> 'void'
    AND ili.description LIKE 'Change order #% — %'
    AND NOT EXISTS (
      SELECT 1 FROM public.change_orders co
      WHERE co.project_id = i.project_id
        AND ili.description = 'Change order #' || co.co_number::text || ' — ' || co.description
    );
  IF skipped > 0 THEN
    RAISE NOTICE 'change_order_billings backfill: skipped % invoice line(s) that look like change-order lines but do not exactly match a generated line for a change order on the invoice project (manual lines are left unattributed)', skipped;
  END IF;
END $$;
