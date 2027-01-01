import { randomBytes } from "node:crypto";
import { runWithDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";
import { InvoicesService } from "../modules/invoices/service";
import { createPrismaClient } from "../db/createPrismaClient";

// Jan 1 audit DATA-2/DATA-3, live on PostgreSQL with synthetic data:
// - manual lines normalize to cents once; header = sum of persisted lines
// - a concurrent edit vs send serializes on the project+invoice locks:
//   either the edit lands first and the send issues the edited amount,
//   or the send lands first and the edit is refused 409. The issued
//   invoice amount always equals its persisted line sum.

process.env.EMAIL_OUTBOX_SEALING_KEY = randomBytes(32).toString("base64");

const appDatabaseUrl = requiredEnvironment("TEST_DATABASE_URL");
const adminDatabaseUrl = requiredEnvironment("TEST_DATABASE_ADMIN_URL");
const adminClient = createPrismaClient(adminDatabaseUrl);
// Concurrency subject: needs parallel connections to reach the locks.
const appClient = createPrismaClient(appDatabaseUrl, { max: 4 });

const org = "35000000-0000-0000-0000-000000000001";
const adminUser = "35000000-0000-0000-0000-000000000011";
const membership = "35000000-0000-0000-0000-000000000021";
const customer = "35000000-0000-0000-0000-000000000031";
const project = "35000000-0000-0000-0000-000000000041";

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for integration tests`);
  return value;
}

function inSession<T>(operation: () => Promise<T>): Promise<T> {
  return runWithDatabaseSession(
    appClient,
    { userId: adminUser, orgId: org, role: "admin" as SupportedRole },
    operation,
    "integration-test",
  );
}

const service = new InvoicesService();
const actor = { orgId: org, actorUserId: adminUser, actorRole: "admin" };

describe("invoice integrity on live PostgreSQL (DATA-2/DATA-3)", () => {
  beforeAll(async () => {
    await adminClient.organization.create({ data: { id: org, name: "Invoice Integrity Org" } });
    await adminClient.appUser.create({
      data: { id: adminUser, authSubject: "invoice-integrity-admin", email: "invoice-integrity-admin@example.com" },
    });
    await adminClient.organizationMembership.create({
      data: { id: membership, orgId: org, userId: adminUser, role: "admin", status: "active" },
    });
    await adminClient.customer.create({
      data: { id: customer, orgId: org, name: "Synthetic Customer", email: "synthetic@example.com" },
    });
    await adminClient.project.create({
      data: { id: project, orgId: org, customerId: customer, name: "Synthetic Integrity Project" },
    });
  });

  afterAll(async () => {
    await adminClient.$disconnect();
    await appClient.$disconnect();
  });

  it("DATA-2: header equals persisted line sum for fractional manual lines", async () => {
    const invoice = await inSession(() =>
      service.create({
        ...actor,
        projectId: project,
        lineItems: [1, 2, 3].map((n) => ({
          description: `Third ${n}`,
          quantity: 0.3333,
          unitOfMeasure: "job",
          unitPrice: 10,
        })),
      }),
    );
    const lines = await adminClient.invoiceLineItem.findMany({ where: { invoiceId: invoice.id } });
    const lineSumCents = lines.reduce((sum, li) => sum + Math.round(Number(li.lineTotal) * 100), 0);
    expect(Math.round(Number(invoice.amount) * 100)).toBe(999);
    expect(lineSumCents).toBe(999);
  });

  it("DATA-3: concurrent edit vs send issues one consistent amount", async () => {
    const draft = await inSession(() =>
      service.create({
        ...actor,
        projectId: project,
        lineItems: [{ description: "Original scope", quantity: 1, unitOfMeasure: "job", unitPrice: 100 }],
      }),
    );

    const [edit, send] = await Promise.allSettled([
      inSession(() =>
        service.update({
          id: draft.id,
          ...actor,
          lineItems: [{ description: "Edited scope", quantity: 1, unitOfMeasure: "job", unitPrice: 250 }],
        }),
      ),
      inSession(() => service.send(draft.id, org, adminUser, "admin")),
    ]);

    // The send always succeeds exactly once; the edit either landed
    // first (issued amount is the edited $250) or was refused after
    // issue (409, issued amount stays $100). Never a mix.
    expect(send.status).toBe("fulfilled");
    const row = await adminClient.invoice.findUniqueOrThrow({ where: { id: draft.id } });
    const lines = await adminClient.invoiceLineItem.findMany({ where: { invoiceId: draft.id } });
    const lineSumCents = lines.reduce((sum, li) => sum + Math.round(Number(li.lineTotal) * 100), 0);
    expect(row.status).toBe("sent");
    expect(Math.round(Number(row.amount) * 100)).toBe(lineSumCents);
    if (edit.status === "fulfilled") {
      expect(Number(row.amount)).toBe(250);
      expect(lines.map((li) => li.description)).toEqual(["Edited scope"]);
    } else {
      expect(edit.reason).toMatchObject({ statusCode: 409 });
      expect(Number(row.amount)).toBe(100);
      expect(lines.map((li) => li.description)).toEqual(["Original scope"]);
    }
  });
});
