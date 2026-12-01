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
});
