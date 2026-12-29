import { PrismaClient } from "@prisma/client";
import { runWithDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";
import { InvoicesService } from "../modules/invoices/service";
import { extractPdfText } from "./helpers/extract-pdf-text";

// Beta fix-list item #2, live on PostgreSQL: an estimate-derived invoice
// must pull approved change orders in as lines. Staging evidence: estimate
// v1 $604.00, accepted proposal $604.00, approved CO-1 $65.00, invoice #1
// Draft $604.00 — the invoice underbilled by $65. The mocked service test
// proves the pricing math; this file proves the live path — the
// change_orders read inside the request-scoped RLS session actually sees
// the approved rows (a policy denial would silently return [] and the
// invoice would come out $604 again), draft change orders stay out, and a
// foreign org's approved change order never leaks in.

const appDatabaseUrl = requiredEnvironment("TEST_DATABASE_URL");
const adminDatabaseUrl = requiredEnvironment("TEST_DATABASE_ADMIN_URL");
const adminClient = new PrismaClient({ datasources: { db: { url: adminDatabaseUrl } } });
const appClient = new PrismaClient({ datasources: { db: { url: appDatabaseUrl } } });

const org = "33000000-0000-0000-0000-000000000001";
const otherOrg = "34000000-0000-0000-0000-000000000002";
const adminUser = "33000000-0000-0000-0000-000000000011";
const membership = "33000000-0000-0000-0000-000000000021";
const project = "33000000-0000-0000-0000-000000000031";
const otherProject = "34000000-0000-0000-0000-000000000032";
const estimate = "33000000-0000-0000-0000-000000000041";
const estimateLine = "33000000-0000-0000-0000-000000000051";
const proposal = "33000000-0000-0000-0000-000000000061";
const approvedChangeOrder = "33000000-0000-0000-0000-000000000071";
const draftChangeOrder = "33000000-0000-0000-0000-000000000072";
const foreignChangeOrder = "34000000-0000-0000-0000-000000000073";
// Second project for the multi-invoice ledger cases: the first test's
// invoice already bills CO-1 on the first project in full, so the
// second-invoice / void-release / progress-share cases need their own
// approved change orders with untouched remaining amounts.
const ledgerProject = "33000000-0000-0000-0000-000000000231";
const ledgerEstimate = "33000000-0000-0000-0000-000000000241";
const ledgerEstimateLine = "33000000-0000-0000-0000-000000000251";
const ledgerProposal = "33000000-0000-0000-0000-000000000261";
const ledgerChangeOrder = "33000000-0000-0000-0000-000000000271";
const ledgerChangeOrderShares = "33000000-0000-0000-0000-000000000272";
// Third project for the progress-shares case: the multi-invoice test above
// bills its project's COs in full, so the 50% + 50% shares need their own
// approved change order with an untouched remaining amount.
const sharesProject = "33000000-0000-0000-0000-000000000331";
const sharesEstimate = "33000000-0000-0000-0000-000000000341";
const sharesEstimateLine = "33000000-0000-0000-0000-000000000351";
const sharesProposal = "33000000-0000-0000-0000-000000000361";
const sharesChangeOrder = "33000000-0000-0000-0000-000000000371";

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for integration tests`);
  return value;
}

function inSession<T>(userId: string, orgId: string, role: SupportedRole, operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(appClient, { userId, orgId, role }, operation, "integration-test");
}

describe("invoice includes approved change orders on live PostgreSQL", () => {
  beforeAll(async () => {
    await adminClient.organization.createMany({
      data: [
        { id: org, name: "Invoice Change Order Org" },
        { id: otherOrg, name: "Invoice Change Order Other Org" },
      ],
    });
    await adminClient.appUser.create({ data: { id: adminUser, authSubject: "invoice-co-admin", email: "invoice-co-admin@example.com" } });
    await adminClient.organizationMembership.create({
      data: { id: membership, orgId: org, userId: adminUser, role: "admin", status: "active" },
    });
    await adminClient.project.createMany({
      data: [
        { id: project, orgId: org, name: "Demo Unit A — Condo Turnover" },
        { id: otherProject, orgId: otherOrg, name: "Foreign Project" },
        { id: ledgerProject, orgId: org, name: "Ledger Project — Multi-Invoice" },
        { id: sharesProject, orgId: org, name: "Shares Project — Progress Billing" },
      ],
    });
    await adminClient.estimate.create({
      data: {
        id: estimate,
        orgId: org,
        projectId: project,
        version: 1,
        status: "ready",
        subtotalCost: 604,
        totalPrice: 604,
        taxPct: 0,
        taxAmount: 0,
      },
    });
    await adminClient.estimateLineItem.create({
      data: {
        id: estimateLine,
        estimateId: estimate,
        description: "Condo turnover",
        quantity: 1,
        unitOfMeasure: "job",
        unitCost: 604,
        lineCost: 604,
        sortOrder: 0,
      },
    });
    await adminClient.proposal.create({
      data: { id: proposal, projectId: project, estimateId: estimate, status: "accepted", finalPrice: 604 },
    });
    await adminClient.changeOrder.createMany({
      data: [
        {
          id: approvedChangeOrder,
          projectId: project,
          estimateId: estimate,
          coNumber: 1,
          description: "Replace storm-door closer (labor only)",
          status: "approved",
          amount: 65,
        },
        {
          id: draftChangeOrder,
          projectId: project,
          estimateId: estimate,
          coNumber: 2,
          description: "Unpriced draft scope",
          status: "draft",
          amount: 100,
        },
        {
          id: foreignChangeOrder,
          projectId: otherProject,
          coNumber: 1,
          description: "Foreign approved scope",
          status: "approved",
          amount: 999,
        },
      ],
    });
    await adminClient.estimate.create({
      data: {
        id: ledgerEstimate,
        orgId: org,
        projectId: ledgerProject,
        version: 1,
        status: "ready",
        subtotalCost: 604,
        totalPrice: 604,
        taxPct: 0,
        taxAmount: 0,
      },
    });
    await adminClient.estimateLineItem.create({
      data: {
        id: ledgerEstimateLine,
        estimateId: ledgerEstimate,
        description: "Condo turnover",
        quantity: 1,
        unitOfMeasure: "job",
        unitCost: 604,
        lineCost: 604,
        sortOrder: 0,
      },
    });
    await adminClient.proposal.create({
      data: { id: ledgerProposal, projectId: ledgerProject, estimateId: ledgerEstimate, status: "accepted", finalPrice: 604 },
    });
    await adminClient.changeOrder.createMany({
      data: [
        {
          id: ledgerChangeOrder,
          projectId: ledgerProject,
          estimateId: ledgerEstimate,
          coNumber: 1,
          description: "Replace storm-door closer (labor only)",
          status: "approved",
          amount: 65,
        },
        {
          id: ledgerChangeOrderShares,
          projectId: ledgerProject,
          estimateId: ledgerEstimate,
          coNumber: 2,
          description: "Add exterior hose bibb",
          status: "approved",
          amount: 100,
        },
      ],
    });
    await adminClient.estimate.create({
      data: {
        id: sharesEstimate,
        orgId: org,
        projectId: sharesProject,
        version: 1,
        status: "ready",
        subtotalCost: 604,
        totalPrice: 604,
        taxPct: 0,
        taxAmount: 0,
      },
    });
    await adminClient.estimateLineItem.create({
      data: {
        id: sharesEstimateLine,
        estimateId: sharesEstimate,
        description: "Condo turnover",
        quantity: 1,
        unitOfMeasure: "job",
        unitCost: 604,
        lineCost: 604,
        sortOrder: 0,
      },
    });
    await adminClient.proposal.create({
      data: { id: sharesProposal, projectId: sharesProject, estimateId: sharesEstimate, status: "accepted", finalPrice: 604 },
    });
    await adminClient.changeOrder.create({
      data: {
        id: sharesChangeOrder,
        projectId: sharesProject,
        estimateId: sharesEstimate,
        coNumber: 1,
        description: "Add exterior hose bibb",
        status: "approved",
        amount: 100,
      },
    });
  });

  afterAll(async () => {
    await adminClient.organization.deleteMany({ where: { id: { in: [org, otherOrg] } } });
    await adminClient.appUser.deleteMany({ where: { id: { in: [adminUser] } } });
    await Promise.all([adminClient.$disconnect(), appClient.$disconnect()]);
  });

  it("bills $604 estimate + $65 approved CO-1 = $669, and the PDF shows the CO line", async () => {
    const created = await inSession(adminUser, org, "admin", () =>
      new InvoicesService().create({
        orgId: org,
        projectId: project,
        actorUserId: adminUser,
        actorRole: "admin",
        estimateId: estimate,
        proposalId: proposal,
      })
    );
    expect(created.amount).toBe(669);

    // Re-read: proves the change-order line persisted, not just that the
    // create call computed it in memory.
    const invoice = await inSession(adminUser, org, "admin", () => new InvoicesService().getById(created.id, org));

    expect(invoice.amount).toBe(669);
    expect(invoice.subtotal).toBe(669);
    expect(invoice.taxAmount).toBe(0);
    expect(invoice.lineItems.map((line) => [line.description, line.lineTotal])).toEqual([
      ["Condo turnover", 604],
      ["Change order #1 — Replace storm-door closer (labor only)", 65],
    ]);
    expect(invoice.lineItems.reduce((sum, line) => sum + line.lineTotal, 0)).toBe(669);
    // The draft change order and the foreign org's approved change order
    // are nowhere on the invoice.
    expect(invoice.lineItems.map((line) => line.description).join("\n")).not.toMatch(/Unpriced draft scope|Foreign approved scope/);

    const createdEvent = invoice.deliveries.find((delivery) => delivery.eventType === "invoice.created");
    expect(createdEvent?.metadata).toMatchObject({ changeOrderIds: [approvedChangeOrder] });

    const pdf = await inSession(adminUser, org, "admin", () => new InvoicesService().getPdf(invoice.id, org));
    const pdfText = extractPdfText(pdf.buffer);
    expect(pdfText).toContain("Change order #1");
    expect(pdfText).toContain("$65.00");
    expect(pdfText).toMatch(/Total\s+\$669\.00/);
  });

  it("does not include approved change orders in a manual line-item invoice", async () => {
    const created = await inSession(adminUser, org, "admin", () =>
      new InvoicesService().create({
        orgId: org,
        projectId: project,
        actorUserId: adminUser,
        actorRole: "admin",
        lineItems: [{ description: "Manual scope", quantity: 1, unitOfMeasure: "job", unitPrice: 100 }],
      })
    );
    expect(created.amount).toBe(100);

    const invoice = await inSession(adminUser, org, "admin", () => new InvoicesService().getById(created.id, org));
    expect(invoice.amount).toBe(100);
    expect(invoice.lineItems.map((line) => line.description)).toEqual(["Manual scope"]);
  });

  // Option A ledger (design doc §1 scenarios 1–3), live on PostgreSQL: an
  // approved change order is billed once in full or once through capped
  // progress shares, and voiding the invoice that billed it releases the
  // amount for a later invoice. The ledger rows are the record of truth —
  // one row per (invoice, change order) — so the second invoice's remaining
  // computation sees the first invoice's billing.
  it("bills an approved change order once across invoices, and void releases it", async () => {
    const createLedgerInvoice = (overrides: { type?: "full" | "progress"; percentComplete?: number; billingCapOverride?: { reason: string } } = {}) =>
      inSession(adminUser, org, "admin", () =>
        new InvoicesService().create({
          orgId: org,
          projectId: ledgerProject,
          actorUserId: adminUser,
          actorRole: "admin",
          estimateId: ledgerEstimate,
          proposalId: ledgerProposal,
          ...overrides,
        })
      );

    // Invoice #1 (full): $604 estimate + $65 CO-1 + $100 CO-2 = $769, both
    // COs billed in full.
    const first = await createLedgerInvoice();
    expect(first.amount).toBe(769);
    const firstLedger = await adminClient.changeOrderBilling.findMany({ where: { invoiceId: first.id } });
    expect(firstLedger.map((row) => [row.changeOrderId, Number(row.billedAmount)]).sort()).toEqual([
      [ledgerChangeOrder, 65],
      [ledgerChangeOrderShares, 100],
    ]);

    // Scenario 1 — a second full invoice excludes the exhausted COs: $604.
    // It also exceeds the cumulative billing cap ($769 already billed
    // against the $604 + $165 cap), so it carries a recorded override —
    // without one the cap refuses it (audit finding 10).
    await expect(createLedgerInvoice()).rejects.toMatchObject({
      details: expect.objectContaining({ code: "billing_cap_exceeded", overageCents: 60400 }),
    });
    const second = await createLedgerInvoice({
      billingCapOverride: { reason: "Ledger scenario: repeat full invoice" },
    });
    expect(second.amount).toBe(604);
    const secondInvoice = await inSession(adminUser, org, "admin", () => new InvoicesService().getById(second.id, org));
    expect(secondInvoice.lineItems.map((line) => line.description)).toEqual(["Condo turnover"]);
    expect(await adminClient.changeOrderBilling.findMany({ where: { invoiceId: second.id } })).toEqual([]);

    // Scenario 3 — a progress invoice after a full invoice charges no CO
    // share either: 50% of the $604 estimate only.
    const third = await createLedgerInvoice({
      type: "progress",
      percentComplete: 50,
      billingCapOverride: { reason: "Ledger scenario: progress after full" },
    });
    expect(third.amount).toBe(302);

    // Void the first invoice (no payments — allowed): its CO amounts
    // release, so the next full invoice bills them again.
    const voided = await inSession(adminUser, org, "admin", () =>
      new InvoicesService().void(first.id, org, adminUser, "admin")
    );
    expect(voided.status).toBe("voided");
    // The voided invoice's ledger rows are kept as history.
    expect(await adminClient.changeOrderBilling.findMany({ where: { invoiceId: first.id } })).toHaveLength(2);

    const fourth = await createLedgerInvoice({
      billingCapOverride: { reason: "Ledger scenario: re-bill after void release" },
    });
    expect(fourth.amount).toBe(769);
    const fourthInvoice = await inSession(adminUser, org, "admin", () => new InvoicesService().getById(fourth.id, org));
    expect(fourthInvoice.lineItems.map((line) => [line.description, line.lineTotal])).toEqual([
      ["Condo turnover", 604],
      ["Change order #1 — Replace storm-door closer (labor only)", 65],
      ["Change order #2 — Add exterior hose bibb", 100],
    ]);

    // Void with a recorded payment is blocked: void reverses no payment,
    // so releasing the CO share while the payment stands would let the
    // customer pay twice for it.
    await adminClient.payment.create({
      data: {
        id: "33000000-0000-0000-0000-000000000281",
        orgId: org,
        invoiceId: fourth.id,
        amount: 100,
        paymentDate: new Date("2026-12-02T00:00:00.000Z"),
        method: "card",
        status: "recorded",
      },
    });
    await expect(
      inSession(adminUser, org, "admin", () => new InvoicesService().void(fourth.id, org, adminUser, "admin"))
    ).rejects.toThrow("recorded payment");
  });

  // Scenario 2 (design doc §1): two 50% progress invoices bill CO-1 once
  // through capped shares ($50 + $50), and the full invoice after them
  // charges nothing more for it.
  it("bills a change order once through capped progress shares, then nothing on the full invoice (scenario 2)", async () => {
    const createSharesInvoice = (overrides: { type?: "full" | "progress"; percentComplete?: number; billingCapOverride?: { reason: string } } = {}) =>
      inSession(adminUser, org, "admin", () =>
        new InvoicesService().create({
          orgId: org,
          projectId: sharesProject,
          actorUserId: adminUser,
          actorRole: "admin",
          estimateId: sharesEstimate,
          proposalId: sharesProposal,
          ...overrides,
        })
      );

    // 50% progress: $302 estimate share + $50 CO-1 share = $352.
    const firstShare = await createSharesInvoice({ type: "progress", percentComplete: 50 });
    expect(firstShare.amount).toBe(352);
    expect((await adminClient.changeOrderBilling.findMany({ where: { invoiceId: firstShare.id } })).map((row) => Number(row.billedAmount))).toEqual([50]);

    // Second 50% progress: the remaining $50 of CO-1, again $352 total.
    const secondShare = await createSharesInvoice({ type: "progress", percentComplete: 50 });
    expect(secondShare.amount).toBe(352);
    expect((await adminClient.changeOrderBilling.findMany({ where: { invoiceId: secondShare.id } })).map((row) => Number(row.billedAmount))).toEqual([50]);

    // Full invoice after 50% + 50%: CO-1 is exhausted — $604, no CO line.
    // Cumulative cap: $704 already billed against the $604 + $100 cap, so
    // the full invoice needs a recorded override (audit finding 10).
    const full = await createSharesInvoice({
      billingCapOverride: { reason: "Shares scenario: full after progress shares" },
    });
    expect(full.billingCapOverride?.overageCents).toBe(60400);
    expect(full.amount).toBe(604);
    const fullInvoice = await inSession(adminUser, org, "admin", () => new InvoicesService().getById(full.id, org));
    expect(fullInvoice.lineItems.map((line) => line.description)).toEqual(["Condo turnover"]);
    expect(await adminClient.changeOrderBilling.findMany({ where: { invoiceId: full.id } })).toEqual([]);
  });
});
