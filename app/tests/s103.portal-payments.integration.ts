import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession, runWithPortalDatabaseSession } from "../db/requestSession";

/**
 * S103 sandbox evidence scenario (design §12, DB/RLS legs) — live
 * PostgreSQL, disposable integration database, synthetic fixtures only.
 * No Stripe calls and no money: provider legs (Checkout test mode, ACH
 * async, dispute simulation) require staging test-mode keys placed via
 * the CI rotation pattern and are retained separately when run.
 * Legs here: forced-RLS tenant isolation both directions, portal session
 * cannot mark its own attempt paid, one-active-attempt structural fence,
 * exactly-once payment linkage uniqueness, refund admin-only writes.
 */
jest.setTimeout(30_000);

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for S103 PostgreSQL integration evidence`);
  return value;
}

const app = new PrismaClient({ datasources: { db: { url: requiredEnvironment("TEST_DATABASE_URL") } } });
const admin = new PrismaClient({ datasources: { db: { url: requiredEnvironment("TEST_DATABASE_ADMIN_URL") } } });

const orgA = randomUUID();
const orgB = randomUUID();
const staffA = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const projectA = randomUUID();
const invoiceA = randomUUID();
const attemptA = randomUUID();
const paymentA = randomUUID();

const portalA = { sessionId: randomUUID(), accessTokenId: randomUUID(), orgId: orgA, customerId: customerA };
const portalB = { sessionId: randomUUID(), accessTokenId: randomUUID(), orgId: orgB, customerId: customerB };

describe("S103 portal payments sandbox (live PostgreSQL RLS evidence)", () => {
  beforeAll(async () => {
    await admin.organization.createMany({ data: [{ id: orgA, name: "S103 Org A" }, { id: orgB, name: "S103 Org B" }] });
    await admin.appUser.create({
      data: { id: staffA, authSubject: `s103-${staffA}`, email: `s103-${staffA}@example.invalid` },
    });
    await admin.customer.createMany({
      data: [
        { id: customerA, orgId: orgA, name: "S103 Customer A" },
        { id: customerB, orgId: orgB, name: "S103 Customer B" },
      ],
    });
    await admin.project.create({ data: { id: projectA, orgId: orgA, customerId: customerA, name: "S103 Project" } });
    await admin.invoice.create({
      data: { id: invoiceA, projectId: projectA, invoiceNumber: 103001, status: "sent", amount: "7105.07" },
    });
    await admin.orgPaymentAccount.create({
      data: {
        orgId: orgA,
        providerAccountId: `acct_s103_${orgA.slice(0, 8)}`,
        onboardingStatus: "complete",
        chargesEnabled: true,
        payoutsEnabled: true,
        livemode: false,
      },
    });
    await admin.portalPaymentAttempt.create({
      data: {
        id: attemptA,
        orgId: orgA,
        invoiceId: invoiceA,
        customerId: customerA,
        amountCents: BigInt(710507),
        status: "checkout_open",
        checkoutSessionId: `cs_test_s103_${attemptA.slice(0, 8)}`,
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      },
    });
  });

  afterAll(async () => {
    await admin.paymentRefund.deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
    await admin.payment.deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
    await admin.portalPaymentAttempt.deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
    await admin.orgPaymentAccount.deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
    await admin.invoice.deleteMany({ where: { id: invoiceA } });
    await admin.project.deleteMany({ where: { id: projectA } });
    await admin.customer.deleteMany({ where: { id: { in: [customerA, customerB] } } });
    await admin.appUser.deleteMany({ where: { id: staffA } });
    await admin.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("portal customer reads own attempt; foreign portal session sees nothing", async () => {
    const own = await runWithPortalDatabaseSession(app, portalA, () =>
      prisma.portalPaymentAttempt.findMany({ where: { invoiceId: invoiceA } }),
    );
    expect(own).toHaveLength(1);
    const foreign = await runWithPortalDatabaseSession(app, portalB, () =>
      prisma.portalPaymentAttempt.findMany({ where: { invoiceId: invoiceA } }),
    );
    expect(foreign).toHaveLength(0);
  });

  it("portal session cannot mark its own attempt succeeded (webhook-only)", async () => {
    await expect(
      runWithPortalDatabaseSession(app, portalA, () =>
        prisma.portalPaymentAttempt.update({ where: { id: attemptA }, data: { status: "succeeded" } }),
      ),
    ).rejects.toThrow();
    const row = await admin.portalPaymentAttempt.findUnique({ where: { id: attemptA } });
    expect(row?.status).toBe("checkout_open");
  });

  it("one active attempt per invoice is structural", async () => {
    await expect(
      admin.portalPaymentAttempt.create({
        data: {
          orgId: orgA,
          invoiceId: invoiceA,
          customerId: customerA,
          amountCents: BigInt(100),
          status: "created",
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow();
  });

  it("exactly-once: second Payment for same attempt/charge is refused", async () => {
    await admin.payment.create({
      data: {
        id: paymentA,
        orgId: orgA,
        invoiceId: invoiceA,
        amount: "7105.07",
        paymentDate: new Date(),
        method: "card",
        attemptId: attemptA,
        providerChargeId: `ch_s103_${attemptA.slice(0, 8)}`,
      },
    });
    await expect(
      admin.payment.create({
        data: {
          orgId: orgA,
          invoiceId: invoiceA,
          amount: "7105.07",
          paymentDate: new Date(),
          method: "card",
          attemptId: attemptA,
          providerChargeId: `ch_s103_dup_${attemptA.slice(0, 8)}`,
        },
      }),
    ).rejects.toThrow();
  });

  it("portal insert cannot create a succeeded attempt; settled attempt is portal-immutable", async () => {
    await expect(
      runWithPortalDatabaseSession(app, portalA, () =>
        prisma.portalPaymentAttempt.create({
          data: {
            orgId: orgA,
            invoiceId: invoiceA,
            customerId: customerA,
            amountCents: BigInt(100),
            status: "succeeded",
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      ),
    ).rejects.toThrow();
    await admin.portalPaymentAttempt.update({ where: { id: attemptA }, data: { status: "succeeded" } });
    const updated = await runWithPortalDatabaseSession(app, portalA, () =>
      prisma.portalPaymentAttempt.updateMany({ where: { id: attemptA }, data: { status: "expired" } }),
    );
    expect(updated.count).toBe(0);
    const row = await admin.portalPaymentAttempt.findUnique({ where: { id: attemptA } });
    expect(row?.status).toBe("succeeded");
  });

  it("refund writes are admin-plane only; portal session denied", async () => {
    await expect(
      runWithPortalDatabaseSession(app, portalA, () =>
        prisma.paymentRefund.create({
          data: {
            orgId: orgA,
            paymentId: paymentA,
            attemptId: attemptA,
            amountCents: BigInt(100),
            reason: "portal self-refund attempt",
            initiatedBy: customerA,
          },
        }),
      ),
    ).rejects.toThrow();

    const refund = await runWithDatabaseSession(
      app,
      { userId: staffA, orgId: orgA, role: "admin" as const },
      () =>
        prisma.paymentRefund.create({
          data: {
            orgId: orgA,
            paymentId: paymentA,
            attemptId: attemptA,
            amountCents: BigInt(100),
            reason: "S103 evidence partial refund",
            initiatedBy: staffA,
          },
        }),
    );
    expect(refund.status).toBe("pending");

    const foreign = await runWithDatabaseSession(
      app,
      { userId: staffA, orgId: orgB, role: "admin" as const },
      () => prisma.paymentRefund.findMany({ where: { paymentId: paymentA } }),
    );
    expect(foreign).toHaveLength(0);

    // Portal balance math reads own-invoice refunds; foreign portal
    // session sees none.
    const ownRefunds = await runWithPortalDatabaseSession(app, portalA, () =>
      prisma.paymentRefund.findMany({ where: { paymentId: paymentA } }),
    );
    expect(ownRefunds).toHaveLength(1);
    const foreignRefunds = await runWithPortalDatabaseSession(app, portalB, () =>
      prisma.paymentRefund.findMany({ where: { paymentId: paymentA } }),
    );
    expect(foreignRefunds).toHaveLength(0);
  });
});
