import fs from "node:fs";
import path from "node:path";

jest.mock("../db/client", () => ({ prisma: {} }));

import { FinancialSummaryService, isFinancialActualsEnabled } from "../modules/intelligence/financialSummary";
import { isJobActualsDetailEnabled, normalizeExpenseDetail } from "../modules/expenses/service";
import {
  BetaTenantLifecycleService, deriveLifecycleState, isBetaTenantLifecycleEnabled,
} from "../modules/beta-lifecycle/service";
import {
  escalationDueAt, isSupportFeedbackEnabled, sanitizeDiagnostics,
} from "../modules/support-feedback/service";

const CO = "123e4567-e89b-42d3-a456-426614174000";

describe("dark flags (Lane D)", () => {
  it("all four flags are OFF by default and production-fenced", () => {
    for (const fn of [isFinancialActualsEnabled, isJobActualsDetailEnabled, isBetaTenantLifecycleEnabled, isSupportFeedbackEnabled]) {
      expect(fn({})).toBe(false);
    }
    expect(isFinancialActualsEnabled({ FINANCIAL_ACTUALS_ENABLED: "true" })).toBe(true);
    expect(isFinancialActualsEnabled({ FINANCIAL_ACTUALS_ENABLED: "true", VERCEL_ENV: "production" })).toBe(false);
    expect(isJobActualsDetailEnabled({ JOB_ACTUALS_DETAIL_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" })).toBe(false);
    expect(isBetaTenantLifecycleEnabled({ BETA_TENANT_LIFECYCLE_ENABLED: "yes" })).toBe(false);
    expect(isSupportFeedbackEnabled({ SUPPORT_FEEDBACK_ENABLED: "true" })).toBe(true);
  });
});

describe("S089 quantity/rate + change-order detail", () => {
  it("accepts exact quantity*rate and approved-CO attribution shape", () => {
    expect(normalizeExpenseDetail(
      { quantity: 2.5, unitRateCents: 4000, unit: "hr", changeOrderId: CO }, 10000,
    )).toEqual({ quantity: 2.5, unitRateCents: 4000, unit: "hr", changeOrderId: CO });
    expect(normalizeExpenseDetail({}, 500)).toEqual(
      { quantity: null, unitRateCents: null, unit: "", changeOrderId: null });
  });
  it("rejects mismatched totals, half-pairs, and missing unit", () => {
    expect(() => normalizeExpenseDetail({ quantity: 2, unitRateCents: 4000, unit: "hr" }, 9999)).toThrow(/amountCents/);
    expect(() => normalizeExpenseDetail({ quantity: 2 }, 8000)).toThrow(/together/);
    expect(() => normalizeExpenseDetail({ quantity: 2, unitRateCents: 4000 }, 8000)).toThrow(/unit/);
    expect(() => normalizeExpenseDetail({ changeOrderId: "nope" }, 100)).toThrow(/UUID/);
    // Exact decimal half-cent: 1.005 * 100 = 100.5 -> 101, not float 100.
    expect(normalizeExpenseDetail({ quantity: 1.005, unitRateCents: 100, unit: "ea" }, 101).quantity).toBe(1.005);
    expect(() => normalizeExpenseDetail({ quantity: 1.005, unitRateCents: 100, unit: "ea" }, 100)).toThrow(/amountCents/);
  });
});

describe("S088 recorded actuals", () => {
  const ledger = { listCurrentWeek: jest.fn(async () => ({
    totalAmount: 0, paymentCount: 0, rangeUtc: null, timezone: null,
  })) };
  const db = {
    $queryRaw: jest.fn(async () => [{ open_amount: 0, overdue_amount: 0, open_invoice_count: 0n, overdue_invoice_count: 0n }]),
    proposal: { findMany: jest.fn(async () => []) },
    estimate: { findMany: jest.fn(async () => []) },
    jobExpense: { groupBy: jest.fn(async () => [
      { jobId: "j1", paymentResponsibility: "contractor", _sum: { amountCents: 12550 }, _count: { _all: 3 } },
      { jobId: "j1", paymentResponsibility: "customer", _sum: { amountCents: 2000 }, _count: { _all: 1 } },
      { jobId: "j2", paymentResponsibility: "contractor", _sum: { amountCents: 450 }, _count: { _all: 1 } },
    ]) },
  };
  it("flag OFF keeps unavailable semantics and never reads expenses", async () => {
    const svc = new FinancialSummaryService(db as never, ledger as never, {});
    const result = await svc.getOrganizationSummary("org-1");
    expect(result.actualJobCosts).toMatchObject({ amount: null, coverage: { status: "unavailable" } });
    expect(db.jobExpense.groupBy).not.toHaveBeenCalled();
  });
  it("flag ON aggregates contractor vs customer-paid, partial coverage, never margin", async () => {
    const svc = new FinancialSummaryService(db as never, ledger as never, { FINANCIAL_ACTUALS_ENABLED: "true" });
    const result = await svc.getOrganizationSummary("org-1");
    expect(db.jobExpense.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: { orgId: "org-1", voidedAt: null },
    }));
    expect(result.actualJobCosts).toMatchObject({
      amount: 130, customerPaidAmount: 20, expenseCount: 5, jobCount: 2,
      coverage: { status: "partial" },
    });
    expect(result.actualJobCosts.coverage.detail).toMatch(/not actual job margin/);
  });
});

describe("S092 lifecycle derivation and guards", () => {
  it("derives suspended/offboarded from latest completed step", () => {
    expect(deriveLifecycleState([
      { step: "suspension", status: "completed" },
      { step: "provision", status: "completed" },
    ]).tenantStatus).toBe("suspended");
    expect(deriveLifecycleState([
      { step: "reactivation", status: "completed" },
      { step: "suspension", status: "completed" },
    ]).tenantStatus).toBe("active");
  });

  function fakeDb(events: Array<Record<string, unknown>> = []) {
    const rows = events.map((e, i) => ({
      id: `e${i}`, note: "", detailJson: {}, actorUserId: "u1",
      createdAt: new Date(2026, 11, 31 - i), ...e,
    }));
    return {
      betaTenantLifecycleEvent: {
        findMany: jest.fn(async () => rows),
        create: jest.fn(async ({ data }: never) => ({
          id: "new", createdAt: new Date(), ...(data as object),
        })),
      },
      organizationMembership: { count: jest.fn(async () => 2) },
      organizationInvite: { count: jest.fn(async () => 1) },
      organizationOnboardingState: { findFirst: jest.fn(async () => ({ status: "completed" })) },
      customer: { count: jest.fn(async () => 3) },
      project: { count: jest.fn(async () => 4) },
      job: { count: jest.fn(async () => 5) },
    };
  }

  it("offboarding requires export first; suspension requires a reason", async () => {
    const svc = new BetaTenantLifecycleService(fakeDb() as never);
    await expect(svc.recordStep({ orgId: "o1", actorUserId: "u1", step: "offboarding", status: "completed", note: "done" }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(svc.recordStep({ orgId: "o1", actorUserId: "u1", step: "suspension", status: "completed" }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("export records a counts-only manifest", async () => {
    const db = fakeDb();
    const svc = new BetaTenantLifecycleService(db as never);
    const row = await svc.recordStep({ orgId: "o1", actorUserId: "u1", step: "export", status: "completed" });
    expect(row.detail).toEqual({ manifest: { customers: 3, projects: 4, jobs: 5, countsOnly: true } });
  });
});

describe("S093 feedback diagnostics and escalation", () => {
  it("diagnostics require consent and allowlisted keys only", () => {
    expect(sanitizeDiagnostics(false, undefined)).toBeNull();
    expect(() => sanitizeDiagnostics(false, { appVersion: "1" })).toThrow(/consent/);
    expect(() => sanitizeDiagnostics(true, { token: "x" })).toThrow(/not allowed/);
    expect(sanitizeDiagnostics(true, { appVersion: "1.2", viewportWidth: 390 }))
      .toEqual({ appVersion: "1.2", viewportWidth: 390 });
  });
  it("P0/P1 escalation windows are defined; P3 has none", () => {
    const from = new Date("2026-12-31T00:00:00.000Z");
    expect(escalationDueAt("P0", from)?.toISOString()).toBe("2026-12-31T04:00:00.000Z");
    expect(escalationDueAt("P1", from)?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(escalationDueAt("P3", from)).toBeNull();
  });
});

describe("Lane D migration", () => {
  const sql = fs.readFileSync(path.join(__dirname,
    "../prisma/migrations/20261231120000_lane_d_s088_s089_s092_s093/migration.sql"), "utf8");
  it("is additive, forced-RLS, and drops nothing", () => {
    for (const expected of [
      "ADD COLUMN IF NOT EXISTS quantity", "ADD COLUMN IF NOT EXISTS change_order_id",
      "CREATE TABLE IF NOT EXISTS public.beta_tenant_lifecycle_events",
      "CREATE TABLE IF NOT EXISTS public.support_feedback_items",
      "ALTER TABLE public.beta_tenant_lifecycle_events FORCE ROW LEVEL SECURITY",
      "ALTER TABLE public.support_feedback_items FORCE ROW LEVEL SECURITY",
      "ALTER TABLE public.support_feedback_events FORCE ROW LEVEL SECURITY",
    ]) expect(sql).toContain(expected);
    expect(sql).not.toMatch(/DROP TABLE|DISABLE ROW LEVEL SECURITY/);
  });
});
