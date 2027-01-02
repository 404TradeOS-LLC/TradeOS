import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toInvoiceDTO } from "../modules/invoices/service";
import { invoiceCreateSchema, invoiceUpdateSchema } from "../backend/controllers/invoices.controller";

/**
 * D10 invoice remainder (Jan 2, 2027): per-invoice estimator override,
 * frozen at send, portal/office display from the frozen value.
 * Legacy rows (both columns NULL) keep falling through live.
 */
function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "inv-1",
    projectId: "proj-1",
    estimateId: null,
    proposalId: null,
    invoiceNumber: 7,
    type: "full",
    status: "sent",
    percentComplete: null,
    amount: 100,
    dueDate: null,
    sentAt: new Date("2027-01-02T00:00:00Z"),
    paidAt: null,
    createdAt: new Date("2027-01-01T00:00:00Z"),
    payments: [],
    deliveries: [],
    ...overrides,
  } as Parameters<typeof toInvoiceDTO>[0];
}

describe("D10 invoice estimator freeze", () => {
  it("frozen estimator wins over a later override edit", () => {
    const dto = toInvoiceDTO(row({
      estimatorFrozenJson: { estimator: { name: "Frozen Fran", mobile: "555-1", email: null } },
      estimatorOverrideJson: { name: "Edited Ed", mobile: null, email: null },
    }));
    expect(dto.estimator).toEqual({ name: "Frozen Fran", mobile: "555-1", email: null });
  });

  it("frozen null suppresses even with an override present", () => {
    const dto = toInvoiceDTO(row({
      estimatorFrozenJson: { estimator: null },
      estimatorOverrideJson: { name: "Edited Ed", mobile: null, email: null },
    }));
    expect(dto.estimator).toBeNull();
  });

  it("legacy/draft rows fall through to the override", () => {
    const dto = toInvoiceDTO(row({
      estimatorFrozenJson: null,
      estimatorOverrideJson: { name: "Draft Dana", mobile: null, email: "d@example.com" },
    }));
    expect(dto.estimator).toEqual({ name: "Draft Dana", mobile: null, email: "d@example.com" });
    expect(dto.estimatorOverride).toEqual({ name: "Draft Dana", mobile: null, email: "d@example.com" });
  });

  it("suppressed override and no override both resolve to no block", () => {
    expect(toInvoiceDTO(row({ estimatorOverrideJson: { suppressed: true } })).estimator).toBeNull();
    expect(toInvoiceDTO(row()).estimator).toBeNull();
    expect(toInvoiceDTO(row()).estimatorOverride).toBeNull();
  });

  it("create/update schemas accept the tri-state override and reject junk", () => {
    const base = { projectId: "00000000-0000-4000-8000-000000000001" };
    expect(invoiceCreateSchema.safeParse({ ...base, estimatorOverride: { suppressed: true } }).success).toBe(true);
    expect(invoiceCreateSchema.safeParse({ ...base, estimatorOverride: { name: "A" } }).success).toBe(true);
    expect(invoiceCreateSchema.safeParse({ ...base, estimatorOverride: { name: "" } }).success).toBe(false);
    expect(invoiceUpdateSchema.safeParse({ estimatorOverride: null }).success).toBe(true);
    expect(invoiceUpdateSchema.safeParse({ estimatorOverride: { bogus: 1 } }).success).toBe(false);
  });

  it("migration is additive nullable columns only", () => {
    const sql = readFileSync(
      join(__dirname, "../prisma/migrations/20270102100000_add_invoice_estimator_freeze/migration.sql"),
      "utf8",
    );
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS estimator_override_json jsonb");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS estimator_frozen_json jsonb");
    expect(sql).not.toMatch(/DROP|DELETE|UPDATE\s+public/i);
  });
});
