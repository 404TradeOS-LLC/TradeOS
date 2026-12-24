import fs from "node:fs";
import path from "node:path";
import {
  centsToDollars,
  classifyConnectEvent,
  decideRefund,
  deriveOnboardingStatus,
  dollarsToCents,
  invoicePayable,
  mapRefundStatus,
  methodFromChargeType,
  nextAttemptStatus,
  requirePortalPaymentsConfig,
} from "../modules/portal-payments/portalPayments";

describe("S103 sandbox slices — pure logic", () => {
  it("config fence: only sandbox flag + sk_test_ + whsec_ + non-production", () => {
    const base = {
      NODE_ENV: "development",
      PORTAL_PAYMENTS_SANDBOX: "true",
      STRIPE_CONNECT_SECRET_KEY: "sk_test_x",
      STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_x",
    } as NodeJS.ProcessEnv;
    expect(requirePortalPaymentsConfig(base)).not.toBeNull();
    expect(requirePortalPaymentsConfig({ ...base, NODE_ENV: "production" })).toBeNull();
    expect(requirePortalPaymentsConfig({ ...base, STRIPE_CONNECT_SECRET_KEY: "sk_live_x" })).toBeNull();
    expect(requirePortalPaymentsConfig({ ...base, STRIPE_CONNECT_WEBHOOK_SECRET: "" })).toBeNull();
    expect(requirePortalPaymentsConfig({ ...base, PORTAL_PAYMENTS_SANDBOX: "false" })).toBeNull();
  });

  it("cents conversion is exact both ways", () => {
    expect(dollarsToCents("7105.07")).toBe(710507);
    expect(dollarsToCents("0.01")).toBe(1);
    expect(dollarsToCents(100)).toBe(10000);
    expect(centsToDollars(710507)).toBe("7105.07");
    expect(centsToDollars(5)).toBe("0.05");
  });

  it("payable statuses exclude draft/void/paid", () => {
    for (const s of ["sent", "viewed", "partially_paid", "overdue"]) expect(invoicePayable(s)).toBe(true);
    for (const s of ["draft", "void", "paid"]) expect(invoicePayable(s)).toBe(false);
  });

  it("refund capped at net collected", () => {
    expect(decideRefund(100000, 25000)).toEqual({ ok: true, amountCents: 75000 });
    expect(decideRefund(100000, 25000, 75001).ok).toBe(false);
    expect(decideRefund(100000, 100000).ok).toBe(false);
    expect(decideRefund(100000, 0, 10.5).ok).toBe(false);
  });

  it("onboarding derivation", () => {
    expect(deriveOnboardingStatus({ charges_enabled: true, payouts_enabled: true })).toBe("complete");
    expect(deriveOnboardingStatus({ details_submitted: true, requirements: { currently_due: ["x"] } })).toBe("restricted");
    expect(deriveOnboardingStatus({ requirements: { disabled_reason: "rejected" } })).toBe("disabled");
    expect(deriveOnboardingStatus({})).toBe("pending");
  });

  it("webhook classification: ACH completed-unpaid is processing, never paid", () => {
    expect(classifyConnectEvent("checkout.session.completed", { payment_status: "paid" })).toBe("record_payment");
    expect(classifyConnectEvent("checkout.session.completed", { payment_status: "unpaid" })).toBe("processing");
    expect(classifyConnectEvent("checkout.session.async_payment_succeeded", {})).toBe("record_payment");
    expect(classifyConnectEvent("checkout.session.async_payment_failed", {})).toBe("failed");
    expect(classifyConnectEvent("charge.refunded", {})).toBe("refund_confirmed");
    expect(classifyConnectEvent("refund.failed", {})).toBe("refund_updated");
    expect(classifyConnectEvent("refund.updated", {})).toBe("refund_updated");
    expect(classifyConnectEvent("refund.created", {})).toBe("refund_updated");
    // Retryable card decline stays inside the active Checkout session.
    expect(classifyConnectEvent("payment_intent.payment_failed", {})).toBe("ignore");
    expect(classifyConnectEvent("account.updated", {})).toBe("account_updated");
    expect(classifyConnectEvent("payout.paid", {})).toBe("ignore");
  });

  it("refund terminal failure is preserved; method derives from charge", () => {
    expect(mapRefundStatus("succeeded")).toBe("succeeded");
    expect(mapRefundStatus("failed")).toBe("failed");
    expect(mapRefundStatus("canceled")).toBe("failed");
    expect(mapRefundStatus("pending")).toBe("pending");
    expect(mapRefundStatus("requires_action")).toBe("pending");
    expect(mapRefundStatus(undefined)).toBe("pending");
    expect(methodFromChargeType("us_bank_account")).toBe("ach");
    expect(methodFromChargeType("card")).toBe("card");
    expect(methodFromChargeType(undefined)).toBe("card");
  });

  it("attempt transitions stay monotonic under out-of-order delivery", () => {
    expect(nextAttemptStatus("succeeded", "expired")).toBeNull();
    expect(nextAttemptStatus("processing", "record_payment")).toBe("succeeded");
    expect(nextAttemptStatus("checkout_open", "processing")).toBe("processing");
    expect(nextAttemptStatus("failed", "record_payment")).toBeNull();
    expect(nextAttemptStatus("succeeded", "record_payment")).toBeNull();
  });
});

describe("S103 migration shape", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261224090000_add_portal_payments_s103/migration.sql"),
    "utf8",
  );

  it("adds the three tables + exactly-once fences additively", () => {
    for (const table of ["org_payment_accounts", "portal_payment_attempts", "payment_refunds"]) {
      expect(migration).toContain(`create table if not exists ${table}`);
      expect(migration).toContain(`alter table ${table} enable row level security`);
      expect(migration).toContain(`alter table ${table} force row level security`);
    }
    expect(migration).toContain("uq_portal_payment_attempts_one_active_per_invoice");
    expect(migration).toContain("uq_payments_attempt_id");
    expect(migration).toContain("uq_payments_provider_charge_id");
    expect(migration).not.toMatch(/drop table|delete from/i);
    // Livemode defaults off; no live enablement in schema.
    expect(migration).toContain("livemode            boolean not null default false");
  });

  it("portal sessions cannot mark attempts paid or touch refunds", () => {
    expect(migration).toContain("portal_payment_attempts_portal_insert_policy");
    expect(migration).toContain("status in ('created','checkout_open','expired','canceled','failed')");
    expect(migration).toContain("payment_refunds_write_policy");
    expect(migration).toContain("current_app_can_administer()");
    expect(migration).toContain("stripe_connect_webhook_lookup");
    // Review repairs: portal insert initial-state fence, portal update
    // source-state fence, customer-scoped refund reads, quarantine
    // journal UPDATE authorization.
    expect(migration).toContain("and status = 'created'");
    expect(migration).toContain("and status in ('created','checkout_open')");
    expect(migration).toContain("payment_refunds_portal_select_policy");
    expect(migration).toContain("stripe_webhook_events_connect_update_policy");
  });
});
