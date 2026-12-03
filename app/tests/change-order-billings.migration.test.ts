import fs from "node:fs";
import path from "node:path";

describe("change-order billing ledger migration (PR #1222, Option A)", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../prisma/migrations/20261203050354_add_change_order_billings/migration.sql"),
    "utf8"
  );

  it("creates the per-invoice ledger table with the (invoice, change order) unique key", () => {
    expect(migration).toContain("CREATE TABLE public.change_order_billings");
    expect(migration).toContain("UNIQUE (invoice_id, change_order_id)");
    expect(migration).toContain("CREATE INDEX change_order_billings_change_order_id_idx");
    expect(migration).toContain("billed_amount     numeric(14,2) NOT NULL");
  });

  it("forces row-level security with the project-joined policies from the invoice_line_items pattern", () => {
    expect(migration).toContain("ALTER TABLE public.change_order_billings FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("change_order_billings_select_policy");
    expect(migration).toContain("change_order_billings_write_policy");
    expect(migration).toContain("current_app_can_write()");
    expect(migration).toContain("invoices.id = change_order_billings.invoice_id");
  });

  it("validates the change order is on the same project as the invoice in the write policy", () => {
    // A foreign key alone does not check this (PostgreSQL FK checks bypass
    // RLS), so the policy must: an own-org invoice paired with a
    // foreign-org change order must fail both the USING and the WITH CHECK
    // clause. Pinned in both clauses (FOR ALL carries one of each).
    const occurrences = migration.split("change_orders.project_id = invoices.project_id").length - 1;
    expect(occurrences).toBe(2);
    expect(migration).toContain("change_orders.id = change_order_billings.change_order_id");
  });

  it("backfills only exact generated change-order lines on estimate-derived invoices and skips loose matches without blocking", () => {
    // Pre-guard #1222 invoices billed change orders only in line text; the
    // backfill records those as ledger rows so the remaining computation
    // sees them. A line counts ONLY when it exactly equals the generated
    // form (`Change order #N — <description>`) for a change order on the
    // invoice's own project, and only on estimate-derived invoices
    // (generated lines exist only there). A hand-typed manual line that
    // merely looks like one is skipped — counted and noticed in the deploy
    // log, never raised — so it cannot block `prisma migrate deploy`.
    // Voided invoices are excluded — void releases.
    expect(migration).toContain("ili.description = 'Change order #' || co.co_number::text || ' — ' || co.description");
    expect(migration).toContain("i.estimate_id IS NOT NULL");
    expect(migration).toContain("i.status <> 'void'");
    expect(migration).toContain("ON CONFLICT (invoice_id, change_order_id) DO NOTHING");
    expect(migration).toContain("RAISE NOTICE 'change_order_billings backfill: skipped");
    expect(migration).not.toContain("RAISE EXCEPTION 'change_order_billings backfill:");
    expect(migration).not.toContain("substring(ili.description from 'Change order #([0-9]+)')");
  });
});
