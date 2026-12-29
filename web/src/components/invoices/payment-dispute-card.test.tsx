import { renderToStaticMarkup } from "react-dom/server";
import { PaymentDisputeBanner, PaymentDisputeCard, type InvoiceDispute } from "./payment-dispute-card";

const noop = async () => {};

function dispute(overrides: Partial<InvoiceDispute> = {}): InvoiceDispute {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    providerDisputeId: "dp_test_synthetic",
    amountCents: 125000,
    reasonLabel: "Fraudulent",
    status: "needs_response",
    state: "action_needed",
    open: true,
    evidenceDueBy: "2027-01-05T00:00:00.000Z",
    openedAt: "2026-12-26T00:00:00.000Z",
    closedAt: null,
    reRequestedAt: null,
    reRequest: { ok: false, reason: "dispute_still_open" },
    ...overrides,
  };
}

describe("PaymentDisputeCard (S103, synthetic)", () => {
  it("open dispute: banner + card, Stripe link-out, portal-silent copy, no re-request", () => {
    const d = dispute();
    const banner = renderToStaticMarkup(<PaymentDisputeBanner disputes={[d]} />);
    expect(banner).toContain("respond in Stripe before the evidence deadline");
    expect(banner).toContain("customer portal stays silent");

    const markup = renderToStaticMarkup(
      <PaymentDisputeCard
        dispute={d}
        projectId="p1"
        invoiceId="i1"
        stripeLinkAction={noop}
        reRequestAction={noop}
      />,
    );
    expect(markup).toContain("evidence needed in Stripe");
    expect(markup).toContain("Respond in Stripe");
    expect(markup).toContain("dp_test_synthetic");
    expect(markup).toContain("owners and admins only");
    expect(markup).not.toContain("Confirm re-request");
  });

  it("lost dispute: gated re-request with explicit confirm, sends nothing", () => {
    const d = dispute({
      status: "lost",
      state: "lost",
      open: false,
      closedAt: "2027-01-10T00:00:00.000Z",
      reRequest: { ok: true },
    });
    expect(renderToStaticMarkup(<PaymentDisputeBanner disputes={[d]} />)).toBe("");
    const markup = renderToStaticMarkup(
      <PaymentDisputeCard
        dispute={d}
        projectId="p1"
        invoiceId="i1"
        stripeLinkAction={noop}
        reRequestAction={noop}
      />,
    );
    expect(markup).toContain("Dispute lost — balance reopened");
    expect(markup).toContain("Nothing has been sent to the customer");
    expect(markup).toContain('type="checkbox"');
    expect(markup).toContain("Confirm re-request (sends nothing)");
    expect(markup).not.toContain("Respond in Stripe");
  });

  it("won dispute: no actions offered", () => {
    const d = dispute({
      status: "won",
      state: "won",
      open: false,
      closedAt: "2027-01-10T00:00:00.000Z",
      reRequest: { ok: false, reason: "dispute_not_lost" },
    });
    const markup = renderToStaticMarkup(
      <PaymentDisputeCard
        dispute={d}
        projectId="p1"
        invoiceId="i1"
        stripeLinkAction={noop}
        reRequestAction={noop}
      />,
    );
    expect(markup).toContain("Dispute won");
    expect(markup).not.toContain("Respond in Stripe");
    expect(markup).not.toContain("Confirm re-request");
  });
});
