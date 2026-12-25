import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  getRequestDatabaseClient,
  runWithDatabaseSession,
  runWithPortalDatabaseSession,
} from "../db/requestSession";

// KNOWN-GAP Lane 2 (policy-matrix Suite A, PR #1480): portal session
// scoping. A customer-portal session (app.role='portal_customer' +
// app.portal_customer_id, exactly as runWithPortalDatabaseSession sets
// them) must see only its own customer's estimates / estimate lines /
// payments, must not see the org billing row, the email delivery
// journal, organization-scope Athena memories, or raw
// organization_settings (settings_json carries taxId / insurancePolicy /
// laborRate / markupPercent), and may see only the logoUrl
// settings_asset_uploads row the portal PDF logo loader legitimately
// reads (app/modules/documents/pdf-logo-storage.ts). Staff must be
// unaffected. Since #927 P1 the legacy Resend webhook GUC plane
// (app.resend_webhook=true, no app.role) gains nothing from the flag:
// journal writes run only through tradeos_private SECURITY DEFINER
// functions. Reproduce-first: against pre-fix policies the portal
// assertions below fail because every org row is visible.

const app = new PrismaClient({ datasources: { db: { url: requiredEnvironment("TEST_DATABASE_URL") } } });
const admin = new PrismaClient({ datasources: { db: { url: requiredEnvironment("TEST_DATABASE_ADMIN_URL") } } });

const orgId = randomUUID();
const ownerId = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const projectA = randomUUID();
const projectB = randomUUID();
const estimateA = randomUUID();
const estimateB = randomUUID();
const lineA = randomUUID();
const lineB = randomUUID();
const invoiceA = randomUUID();
const invoiceB = randomUUID();
const paymentA = randomUUID();
const paymentB = randomUUID();
const tokenA = randomUUID();
const sessionA = randomUUID();
const sessionHashA = `portal-session-${randomUUID()}`;
const memoryId = randomUUID();
const settingsId = randomUUID();
const logoUploadId = randomUUID();
const darkUploadId = randomUUID();
const journalMessageId = `msg-${randomUUID()}`;
const journalEventId = `evt-${randomUUID()}`;
const expiresAt = new Date("2099-01-01T00:00:00.000Z");

async function countVisible(sql: Prisma.Sql): Promise<number> {
  const client = getRequestDatabaseClient();
  if (!client) throw new Error("request database client missing");
  const rows = await client.$queryRaw<Array<{ n: number }>>(sql);
  return Number(rows[0].n);
}

function portalCounts() {
  return runWithPortalDatabaseSession(
    app,
    { sessionId: sessionA, accessTokenId: tokenA, orgId, customerId: customerA },
    async () => ({
      ownEstimate: await countVisible(Prisma.sql`select count(*)::int as n from estimates where id = ${estimateA}::uuid`),
      otherEstimate: await countVisible(Prisma.sql`select count(*)::int as n from estimates where id = ${estimateB}::uuid`),
      ownLine: await countVisible(Prisma.sql`select count(*)::int as n from estimate_line_items where id = ${lineA}::uuid`),
      otherLine: await countVisible(Prisma.sql`select count(*)::int as n from estimate_line_items where id = ${lineB}::uuid`),
      ownPayment: await countVisible(Prisma.sql`select count(*)::int as n from payments where id = ${paymentA}::uuid`),
      otherPayment: await countVisible(Prisma.sql`select count(*)::int as n from payments where id = ${paymentB}::uuid`),
      billing: await countVisible(Prisma.sql`select count(*)::int as n from organization_billing where org_id = ${orgId}::uuid`),
      journalMessages: await countVisible(Prisma.sql`select count(*)::int as n from email_delivery_messages where org_id = ${orgId}::uuid`),
      journalEvents: await countVisible(Prisma.sql`select count(*)::int as n from email_delivery_events where org_id = ${orgId}::uuid`),
      athenaMemory: await countVisible(Prisma.sql`select count(*)::int as n from athena_memories where id = ${memoryId}::uuid`),
      settings: await countVisible(Prisma.sql`select count(*)::int as n from organization_settings where org_id = ${orgId}::uuid`),
      logoAsset: await countVisible(Prisma.sql`select count(*)::int as n from settings_asset_uploads where id = ${logoUploadId}::uuid`),
      darkLogoAsset: await countVisible(Prisma.sql`select count(*)::int as n from settings_asset_uploads where id = ${darkUploadId}::uuid`),
    }),
    "integration-test",
    sessionHashA,
  );
}

describe("portal session scoping RLS (KNOWN-GAP Lane 2)", () => {
  beforeAll(async () => {
    await admin.organization.create({ data: { id: orgId, name: "Portal Scoping Org" } });
    await admin.appUser.create({
      data: { id: ownerId, authSubject: `portal-scoping-${ownerId}`, email: `portal-scoping-${ownerId}@example.com` },
    });
    await admin.customer.createMany({
      data: [
        { id: customerA, orgId, name: "Portal Customer A" },
        { id: customerB, orgId, name: "Portal Customer B" },
      ],
    });
    await admin.project.createMany({
      data: [
        { id: projectA, orgId, customerId: customerA, name: "Project A" },
        { id: projectB, orgId, customerId: customerB, name: "Project B" },
      ],
    });
    await admin.estimate.createMany({
      data: [
        { id: estimateA, orgId, projectId: projectA, version: 1 },
        { id: estimateB, orgId, projectId: projectB, version: 1 },
      ],
    });
    await admin.estimateLineItem.createMany({
      data: [
        { id: lineA, estimateId: estimateA, description: "Line A", quantity: 1, unitOfMeasure: "ea", unitCost: 10, lineCost: 10 },
        { id: lineB, estimateId: estimateB, description: "Line B", quantity: 1, unitOfMeasure: "ea", unitCost: 20, lineCost: 20 },
      ],
    });
    await admin.invoice.createMany({
      data: [
        { id: invoiceA, projectId: projectA, invoiceNumber: 1, status: "sent", amount: 100 },
        { id: invoiceB, projectId: projectB, invoiceNumber: 1, status: "sent", amount: 200 },
      ],
    });
    await admin.payment.createMany({
      data: [
        { id: paymentA, orgId, invoiceId: invoiceA, amount: 100, paymentDate: new Date(), method: "cash" },
        { id: paymentB, orgId, invoiceId: invoiceB, amount: 200, paymentDate: new Date(), method: "cash" },
      ],
    });
    await admin.customerPortalAccessToken.create({
      data: { id: tokenA, orgId, customerId: customerA, tokenHash: `portal-token-${randomUUID()}`, expiresAt },
    });
    await admin.customerPortalSession.create({
      data: { id: sessionA, orgId, customerId: customerA, accessTokenId: tokenA, sessionHash: sessionHashA, expiresAt },
    });
    await admin.athenaMemory.create({
      data: {
        id: memoryId,
        orgId,
        scope: "organization",
        subjectId: orgId,
        kind: "fact",
        sourceKind: "event",
        confidence: 0.9,
        visibility: "organization",
        createdByActorType: "user",
        createdByActorId: ownerId,
        updatedByActorType: "user",
        updatedByActorId: ownerId,
      },
    });
    await admin.organizationSettings.create({
      data: { id: settingsId, orgId, settingsJson: { companyName: "Portal Scoping Org", taxId: "synthetic" } },
    });
    await admin.settingsAssetUpload.createMany({
      data: [
        {
          id: logoUploadId,
          orgId,
          assetKey: "logoUrl",
          storageBucket: "project-files",
          storagePath: `organizations/${orgId}/brand-assets/logoUrl-${randomUUID()}`,
          contentType: "image/png",
          sizeBytes: 100,
        },
        {
          id: darkUploadId,
          orgId,
          assetKey: "darkLogoUrl",
          storageBucket: "project-files",
          storagePath: `organizations/${orgId}/brand-assets/darkLogoUrl-${randomUUID()}`,
          contentType: "image/png",
          sizeBytes: 100,
        },
      ],
    });
    await admin.$executeRaw(Prisma.sql`
      insert into organization_billing (org_id, stripe_customer_id, plan, status)
      values (${orgId}::uuid, ${`cus_${randomUUID()}`}, 'pro', 'active')
    `);
    await admin.$executeRaw(Prisma.sql`
      insert into email_delivery_messages (provider_message_id, org_id, kind)
      values (${journalMessageId}, ${orgId}::uuid, 'customer_portal_access')
    `);
    await admin.$executeRaw(Prisma.sql`
      insert into email_delivery_events (svix_id, event_type, provider_message_id, org_id, payload_digest)
      values (${journalEventId}, 'email.delivered', ${journalMessageId}, ${orgId}::uuid, ${"a".repeat(64)})
    `);
  });

  afterAll(async () => {
    await admin.organization.delete({ where: { id: orgId } }).catch(() => undefined);
    await admin.appUser.delete({ where: { id: ownerId } }).catch(() => undefined);
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("scopes portal estimates, lines, and payments to the session's own customer", async () => {
    const counts = await portalCounts();
    expect(counts.ownEstimate).toBe(1);
    expect(counts.otherEstimate).toBe(0);
    expect(counts.ownLine).toBe(1);
    expect(counts.otherLine).toBe(0);
    expect(counts.ownPayment).toBe(1);
    expect(counts.otherPayment).toBe(0);
  });

  it("denies portal sessions billing, email journal, Athena memories, and raw settings", async () => {
    const counts = await portalCounts();
    expect(counts.billing).toBe(0);
    expect(counts.journalMessages).toBe(0);
    expect(counts.journalEvents).toBe(0);
    expect(counts.athenaMemory).toBe(0);
    expect(counts.settings).toBe(0);
  });

  it("preserves only the logoUrl brand-asset row the portal PDF loader reads", async () => {
    const counts = await portalCounts();
    expect(counts.logoAsset).toBe(1);
    expect(counts.darkLogoAsset).toBe(0);
  });

  it("leaves staff sessions unaffected across both customers and org surfaces", async () => {
    const counts = await runWithDatabaseSession(
      app,
      { userId: ownerId, orgId, role: "owner" },
      async () => ({
        estimates: await countVisible(Prisma.sql`select count(*)::int as n from estimates where org_id = ${orgId}::uuid`),
        payments: await countVisible(Prisma.sql`select count(*)::int as n from payments where org_id = ${orgId}::uuid`),
        billing: await countVisible(Prisma.sql`select count(*)::int as n from organization_billing where org_id = ${orgId}::uuid`),
        journalMessages: await countVisible(Prisma.sql`select count(*)::int as n from email_delivery_messages where org_id = ${orgId}::uuid`),
        journalEvents: await countVisible(Prisma.sql`select count(*)::int as n from email_delivery_events where org_id = ${orgId}::uuid`),
        athenaMemory: await countVisible(Prisma.sql`select count(*)::int as n from athena_memories where id = ${memoryId}::uuid`),
        settings: await countVisible(Prisma.sql`select count(*)::int as n from organization_settings where org_id = ${orgId}::uuid`),
        assets: await countVisible(Prisma.sql`select count(*)::int as n from settings_asset_uploads where org_id = ${orgId}::uuid`),
      }),
      "integration-test",
    );
    expect(counts).toEqual({
      estimates: 2,
      payments: 2,
      billing: 1,
      journalMessages: 1,
      journalEvents: 1,
      athenaMemory: 1,
      settings: 1,
      assets: 2,
    });
  });

  it("gives the legacy Resend webhook GUC plane (flag only, no app.role) no journal access (#927 P1)", async () => {
    const counts = await app.$transaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`select set_config('app.resend_webhook', 'true', true)`);
      const messages = await transaction.$queryRaw<Array<{ n: number }>>(
        Prisma.sql`select count(*)::int as n from email_delivery_messages where org_id = ${orgId}::uuid`,
      );
      const events = await transaction.$queryRaw<Array<{ n: number }>>(
        Prisma.sql`select count(*)::int as n from email_delivery_events where org_id = ${orgId}::uuid`,
      );
      return { messages: Number(messages[0].n), events: Number(events[0].n) };
    });
    expect(counts).toEqual({ messages: 0, events: 0 });
  });
});

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for portal session scoping integration evidence`);
  return value;
}
