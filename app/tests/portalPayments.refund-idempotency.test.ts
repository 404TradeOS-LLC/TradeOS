// Refund-request idempotency (audit Dec 27, lane 03 finding 4): a keyed
// retry replays/reconciles the original refund row instead of reserving a
// second refund; the same key with different details is a 409. Stripe is
// a stub — no provider call leaves the process.
const mockPrisma = {
  payment: { findFirst: jest.fn() },
  paymentDispute: { findFirst: jest.fn() },
  orgPaymentAccount: { findUnique: jest.fn() },
  paymentRefund: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  portalPaymentAttempt: { findUnique: jest.fn(), update: jest.fn() },
  invoice: { findUnique: jest.fn(), update: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma, basePrisma: mockPrisma }));
jest.mock("../db/requestSession", () => ({
  runWithDatabaseSession: (_client: unknown, _auth: unknown, operation: () => unknown) => operation(),
  runWithPortalDatabaseSession: (_client: unknown, _ctx: unknown, operation: () => unknown) => operation(),
}));

import { PortalPaymentsService } from "../modules/portal-payments/service";

const auth = { userId: "user-1", orgId: "org-1", role: "owner" } as never;
const KEY = "9a8b7c6d-5e4f-4321-8abc-0123456789ab";

function paymentRow() {
  return {
    id: "payment-1",
    orgId: "org-1",
    invoiceId: "invoice-1",
    amount: "500.00",
    providerChargeId: "ch_test_1",
    attempt: { id: "attempt-1", status: "succeeded", amountCents: 50000n },
  };
}

describe("PortalPaymentsService.refund idempotency", () => {
  const stripe = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PORTAL_PAYMENTS_SANDBOX = "true";
    process.env.STRIPE_CONNECT_SECRET_KEY = "sk_test_unit";
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_unit";
    mockPrisma.payment.findFirst.mockResolvedValue(paymentRow());
    mockPrisma.paymentDispute.findFirst.mockResolvedValue(null);
    mockPrisma.orgPaymentAccount.findUnique.mockResolvedValue({ providerAccountId: "acct_test_1" });
    mockPrisma.paymentRefund.findFirst.mockResolvedValue(null);
    mockPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockPrisma.paymentRefund.update.mockResolvedValue({});
    mockPrisma.portalPaymentAttempt.findUnique.mockResolvedValue(null);
    mockPrisma.invoice.findUnique.mockResolvedValue(null);
    stripe.mockResolvedValue({ id: "re_test_1", status: "succeeded" });
  });

  afterAll(() => {
    delete process.env.PORTAL_PAYMENTS_SANDBOX;
    delete process.env.STRIPE_CONNECT_SECRET_KEY;
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  });

  it("stores the request key on a fresh refund and replays it without a second provider call", async () => {
    mockPrisma.paymentRefund.create.mockResolvedValue({
      id: "refund-1",
      amountCents: 20000n,
      status: "pending",
      providerRefundId: null,
    });
    const service = new PortalPaymentsService(stripe as never);
    const input = { amountCents: 20000, reason: "duplicate charge" };

    const first = await service.refund(auth, "payment-1", input, KEY);
    expect(first).toEqual({ refundId: "refund-1", amountCents: 20000, status: "succeeded", replayed: false });
    const createData = mockPrisma.paymentRefund.create.mock.calls[0][0].data;
    expect(createData.createRequestKey).toBe(KEY);
    expect(createData.createRequestHash).toEqual(expect.any(String));
    expect(stripe).toHaveBeenCalledTimes(1);
    expect(stripe.mock.calls[0][1].idempotencyKey).toBe("tradeos-refund-refund-1");

    // Retry after a lost response: the keyed row now carries the provider
    // id, so the retry returns it and never calls Stripe again.
    mockPrisma.paymentRefund.findFirst.mockResolvedValue({
      id: "refund-1",
      amountCents: 20000n,
      status: "succeeded",
      providerRefundId: "re_test_1",
      createRequestKey: KEY,
      createRequestHash: createData.createRequestHash,
    });
    const replay = await service.refund(auth, "payment-1", input, KEY);
    expect(replay).toEqual({ refundId: "refund-1", amountCents: 20000, status: "succeeded", replayed: true });
    expect(stripe).toHaveBeenCalledTimes(1);
    expect(mockPrisma.paymentRefund.create).toHaveBeenCalledTimes(1);
  });

  it("refuses the same refund key with different details", async () => {
    mockPrisma.paymentRefund.findFirst.mockResolvedValue({
      id: "refund-1",
      amountCents: 20000n,
      status: "succeeded",
      providerRefundId: "re_test_1",
      createRequestKey: KEY,
      createRequestHash: "a-different-hash",
    });
    const service = new PortalPaymentsService(stripe as never);
    await expect(
      service.refund(auth, "payment-1", { amountCents: 10000, reason: "partial" }, KEY)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(stripe).not.toHaveBeenCalled();
    expect(mockPrisma.paymentRefund.create).not.toHaveBeenCalled();
  });

  it("stamps a key onto an unkeyed uncertain reservation instead of reserving a second refund", async () => {
    // Earlier unkeyed attempt timed out before the provider answered:
    // pending row, no provider id. A keyed retry reconciles that row and
    // stamps the key so the caller's next retry replays it.
    mockPrisma.paymentRefund.findFirst
      .mockResolvedValueOnce(null) // keyed lookup misses
      .mockResolvedValueOnce({
        id: "refund-uncertain",
        amountCents: 20000n,
        status: "pending",
        providerRefundId: null,
        createRequestKey: null,
        createRequestHash: null,
      });
    mockPrisma.paymentRefund.update.mockResolvedValue({
      id: "refund-uncertain",
      amountCents: 20000n,
      status: "pending",
      providerRefundId: null,
      createRequestKey: KEY,
    });
    const service = new PortalPaymentsService(stripe as never);

    const result = await service.refund(auth, "payment-1", { amountCents: 20000, reason: "retry" }, KEY);
    expect(result.refundId).toBe("refund-uncertain");
    expect(result.replayed).toBe(true);
    expect(mockPrisma.paymentRefund.create).not.toHaveBeenCalled();
    expect(mockPrisma.paymentRefund.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "refund-uncertain" },
        data: expect.objectContaining({ createRequestKey: KEY }),
      })
    );
    // Reconcile runs under the original refund id's Stripe key.
    expect(stripe.mock.calls[0][1].idempotencyKey).toBe("tradeos-refund-refund-uncertain");
  });

  it("refuses a new key while a differently-keyed refund is still reconciling", async () => {
    mockPrisma.paymentRefund.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "refund-uncertain",
        amountCents: 20000n,
        status: "pending",
        providerRefundId: null,
        createRequestKey: "11111111-2222-4333-8444-555555555555",
        createRequestHash: "other-hash",
      });
    const service = new PortalPaymentsService(stripe as never);
    await expect(
      service.refund(auth, "payment-1", { amountCents: 20000, reason: "retry" }, KEY)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(stripe).not.toHaveBeenCalled();
    expect(mockPrisma.paymentRefund.create).not.toHaveBeenCalled();
  });
});

describe("payment/refund idempotency migration shape", () => {
  it("adds nullable key/hash pairs with unique indexes, additively", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const migration = fs.readFileSync(
      path.join(__dirname, "../prisma/migrations/20261227233000_add_payment_refund_idempotency_keys/migration.sql"),
      "utf8"
    );
    expect(migration).toContain("ALTER TABLE payments");
    expect(migration).toContain("ALTER TABLE payment_refunds");
    expect(migration).toContain("payments_org_invoice_create_request_key");
    expect(migration).toContain("payment_refunds_org_payment_create_request_key");
    expect(migration).toContain("payments_create_request_pair_check");
    expect(migration).toContain("payment_refunds_create_request_pair_check");
    expect(migration).not.toMatch(/drop table|drop column|delete from/i);
  });
});
