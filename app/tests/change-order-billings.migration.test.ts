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

  it("backfills pre-guard invoices from line descriptions and fails loudly on unmatchable lines", () => {
    // Pre-guard #1222 invoices billed change orders only in line text
    // (`Change order #N — …`); the backfill records those as ledger rows so
    // the remaining computation sees them. Voided invoices are excluded —
    // void releases.
    expect(migration).toContain("Change order #% — %");
    expect(migration).toContain("co.co_number = (substring(ili.description from 'Change order #([0-9]+)')::int)");
    expect(migration).toContain("i.status <> 'void'");
    expect(migration).toContain("RAISE EXCEPTION 'change_order_billings backfill:");
    expect(migration).toContain("ON CONFLICT (invoice_id, change_order_id) DO NOTHING");
  });
});
