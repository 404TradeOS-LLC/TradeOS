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
  )
) WITH CHECK (
  current_app_can_write() AND EXISTS (
    SELECT 1 FROM public.invoices
    JOIN public.projects ON projects.id = invoices.project_id
    WHERE invoices.id = change_order_billings.invoice_id
  )
);

-- Backfill for pre-guard #1222 invoices: ledger rows only exist for
-- invoices created after this guard lands, so amounts billed by earlier
-- #1222 invoices are invisible to the remaining computation unless
-- backfilled. The only record of them is the invoice line description
-- (`Change order #N — …`; co_number is unique per project). Match each CO
-- line to its change order and record line_total as billed. Voided
-- invoices are excluded — void releases, so their amounts must not count
-- as billed. Fails loudly if any CO line cannot be matched, rather than
-- silently under-counting.
DO $$
DECLARE
  unmatched integer;
BEGIN
  SELECT count(*) INTO unmatched
  FROM public.invoice_line_items ili
  JOIN public.invoices i ON i.id = ili.invoice_id
  WHERE i.status <> 'void'
    AND ili.description LIKE 'Change order #% — %'
    AND NOT EXISTS (
      SELECT 1 FROM public.change_orders co
      WHERE co.project_id = i.project_id
        AND co.co_number = (substring(ili.description from 'Change order #([0-9]+)')::int)
    );
  IF unmatched > 0 THEN
    RAISE EXCEPTION 'change_order_billings backfill: % invoice line(s) describe a change order that cannot be matched to a change order on the invoice project', unmatched;
  END IF;

  INSERT INTO public.change_order_billings (id, invoice_id, change_order_id, billed_amount, created_at)
  SELECT gen_random_uuid(), i.id, co.id, ili.line_total, i.created_at
  FROM public.invoice_line_items ili
  JOIN public.invoices i ON i.id = ili.invoice_id
  JOIN public.change_orders co
    ON co.project_id = i.project_id
   AND co.co_number = (substring(ili.description from 'Change order #([0-9]+)')::int)
  WHERE i.status <> 'void'
    AND ili.description LIKE 'Change order #% — %'
  ON CONFLICT (invoice_id, change_order_id) DO NOTHING;
END $$;
