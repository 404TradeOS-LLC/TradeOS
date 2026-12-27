import fs from "node:fs";
import path from "node:path";
import {
  centsToDollars,
  classifyConnectEvent,
  decideDisputeReRequest,
  disputePresentationState,
  disputeReasonLabel,
  isOpenDisputeStatus,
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


describe("S103 disputes — design 2026-12-26 (sandbox-only, dark)", () => {
  it("classifies the full dispute event family", () => {
    expect(classifyConnectEvent("charge.dispute.created", {})).toBe("dispute_opened");
    expect(classifyConnectEvent("charge.dispute.updated", {})).toBe("dispute_updated");
    expect(classifyConnectEvent("charge.dispute.funds_withdrawn", {})).toBe("dispute_updated");
    expect(classifyConnectEvent("charge.dispute.funds_reinstated", {})).toBe("dispute_updated");
    expect(classifyConnectEvent("charge.dispute.closed", {})).toBe("dispute_closed");
  });

  it("open/closed status mapping fails closed on unknown statuses", () => {
    for (const st of ["warning_needs_response", "warning_under_review", "needs_response", "under_review"]) {
      expect(isOpenDisputeStatus(st)).toBe(true);
    }
    for (const st of ["warning_closed", "charge_refunded", "won", "lost"]) {
      expect(isOpenDisputeStatus(st)).toBe(false);
    }
    // Unknown = treated open (portal silent, re-request gated) and never
    // presented as resolved.
    expect(isOpenDisputeStatus("something_new")).toBe(true);
    expect(disputePresentationState("something_new")).toBe("action_needed");
    expect(disputePresentationState("needs_response")).toBe("action_needed");
    expect(disputePresentationState("under_review")).toBe("under_review");
    expect(disputePresentationState("won")).toBe("won");
    expect(disputePresentationState("lost")).toBe("lost");
    expect(disputePresentationState("charge_refunded")).toBe("closed_other");
    expect(disputeReasonLabel("fraudulent")).toBe("Fraudulent");
    expect(disputeReasonLabel(null)).toContain("not provided");
  });

  it("re-request is gated: lost + balance + explicit confirm, never auto-send", () => {
    const base = { status: "lost", balanceDueCents: 50000, alreadyReRequested: false, confirmed: true };
    expect(decideDisputeReRequest(base)).toEqual({
      ok: true,
      autoSend: false,
      requiresExplicitConfirmation: true,
    });
    expect(decideDisputeReRequest({ ...base, status: "needs_response" })).toMatchObject({
      ok: false, autoSend: false, reason: "dispute_still_open",
    });
    expect(decideDisputeReRequest({ ...base, status: "won" })).toMatchObject({ reason: "dispute_not_lost" });
    expect(decideDisputeReRequest({ ...base, confirmed: false })).toMatchObject({
      reason: "confirmation_required",
    });
    expect(decideDisputeReRequest({ ...base, balanceDueCents: 0 })).toMatchObject({ reason: "no_balance_due" });
    expect(decideDisputeReRequest({ ...base, alreadyReRequested: true })).toMatchObject({
      reason: "already_re_requested",
    });
  });

  it("dispute migration: owner/admin only, no portal policy, livemode fenced false", () => {
    const sql = fs.readFileSync(
      path.join(__dirname, "../prisma/migrations/20261226190000_add_payment_disputes_s103/migration.sql"),
      "utf8",
    );
    expect(sql).toContain("create table if not exists payment_disputes");
    expect(sql).toContain("alter table payment_disputes force row level security");
    expect(sql).toContain("check (livemode = false)");
    expect(sql).toContain("provider_dispute_id text not null unique");
    expect(sql).toContain("current_app_role()) in ('owner', 'admin')");
    // Portal silent: no portal_customer policy may exist on this table.
    expect(sql).not.toMatch(/create policy[^;]*portal_customer/);
    expect(sql).not.toMatch(/drop table|delete from/i);
  });

  it("service guards: portal silent, refund blocked, re-request sends nothing", () => {
    const service = fs.readFileSync(
      path.join(__dirname, "../modules/portal-payments/service.ts"),
      "utf8",
    );
    // Eligibility + checkout hide/refuse generically while dispute open.
    expect(service).toContain('failureCode: "dispute_open"');
    expect(service).toContain("!openDisputeAttempt");
    // Authoritative dispute retrieval, unknown status quarantined.
    expect(service).toContain("/disputes/${encodeURIComponent(object.id)}");
    expect(service).toContain("DISPUTE_STATUSES");
    // Stripe link-out for evidence; no evidence upload path.
    expect(service).toContain("/login_links");
    // Re-request records the gate and explicitly sends nothing.
    expect(service).toContain("autoSend: false as const");
    expect(service).toContain("sent: false as const");
    expect(service).not.toMatch(/enqueueDocumentEmail|sendMail|outbox/i);
  });
});
