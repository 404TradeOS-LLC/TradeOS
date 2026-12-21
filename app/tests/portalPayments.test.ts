import { canTransition, decidePaymentAmount, eventModeAccepted, portalPaymentsEnabled } from "../modules/portal-payments/portalPayments";

describe("S103 portal payments sandbox logic", () => {
  it("amount: full balance default, partial allowed, over-balance refused", () => {
    expect(decidePaymentAmount(710507)).toEqual({ ok: true, amountCents: 710507 });
    expect(decidePaymentAmount(710507, 100000)).toEqual({ ok: true, amountCents: 100000 });
    expect(decidePaymentAmount(710507, 710508).ok).toBe(false);
    expect(decidePaymentAmount(710507, 50).ok).toBe(false);
    expect(decidePaymentAmount(0).ok).toBe(false);
    expect(decidePaymentAmount(1000, 10.5).ok).toBe(false);
  });
  it("state machine monotonic; succeeded terminal except refund", () => {
    expect(canTransition("checkout_open", "processing")).toBe(true);
    expect(canTransition("processing", "succeeded")).toBe(true);
    expect(canTransition("succeeded", "expired")).toBe(false);
    expect(canTransition("succeeded", "partially_refunded")).toBe(true);
    expect(canTransition("failed", "succeeded")).toBe(false);
  });
  it("mode fence + fail-closed enablement", () => {
    expect(eventModeAccepted(false, "development")).toBe(true);
    expect(eventModeAccepted(true, "development")).toBe(false);
    expect(eventModeAccepted(false, "production")).toBe(false);
    expect(portalPaymentsEnabled({ NODE_ENV: "production", PORTAL_PAYMENTS_SANDBOX: "true", STRIPE_CONNECT_SECRET_KEY: "sk_test_x" } as NodeJS.ProcessEnv)).toBe(false);
    expect(portalPaymentsEnabled({ NODE_ENV: "development", PORTAL_PAYMENTS_SANDBOX: "true", STRIPE_CONNECT_SECRET_KEY: "sk_live_x" } as NodeJS.ProcessEnv)).toBe(false);
    expect(portalPaymentsEnabled({ NODE_ENV: "development", PORTAL_PAYMENTS_SANDBOX: "true", STRIPE_CONNECT_SECRET_KEY: "sk_test_x" } as NodeJS.ProcessEnv)).toBe(true);
  });
});
