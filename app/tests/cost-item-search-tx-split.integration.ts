import { PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession } from "../db/requestSession";
import { costDatabaseController } from "../backend/controllers/costDatabase.controller";

// Live PostgreSQL coverage for the S094 cost-item search short-transaction
// split (costbook-search-concurrent). Both search routes now mount before
// databaseSession; the controller establishes the validated session actor
// and runs the one org-scoped query inside runInDatabaseTransaction, then
// merges shared reference rows after that transaction commits. These tests
// prove, against real PostgreSQL with forced RLS, that the split preserves
// tenant isolation: each org sees only its own CostItem rows (plus the
// shared knowledge-reference rows), successive tenants on the same process
// do not bleed into each other, and a role without costbook.read is denied
// before any database work.
//
// Fixture UUIDs use the 56000000 range, unused by other integration files
// sharing this database.
const appDatabaseUrl = requiredEnvironment("TEST_DATABASE_URL");
const adminDatabaseUrl = requiredEnvironment("TEST_DATABASE_ADMIN_URL");
const appClient = new PrismaClient({ datasources: { db: { url: appDatabaseUrl } } });
const adminClient = new PrismaClient({ datasources: { db: { url: adminDatabaseUrl } } });

const orgA = "56000000-0000-0000-0000-000000000001";
const orgB = "56000000-0000-0000-0000-000000000002";
const userA = "56000000-0000-0000-0000-000000000011";
const userB = "56000000-0000-0000-0000-000000000021";

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for integration tests`);
  return value;
}

async function seedOrg(orgId: string, userId: string, label: string) {
  await adminClient.organization.create({ data: { id: orgId, name: `Search TxSplit ${label}` } });
  await adminClient.appUser.create({
    data: { id: userId, authSubject: `search-txsplit-${label.toLowerCase()}`, email: `search-txsplit-${label.toLowerCase()}@example.com` },
  });
  await adminClient.organizationMembership.create({
    data: {
      id: `56000000-0000-0000-0000-0000000000${label === "A" ? "31" : "41"}`,
      orgId,
      userId,
      role: "owner",
      status: "active",
    },
  });
  // Hierarchy writes require the authenticated-organization context
  // (active-parent trigger + write RLS), so seed them inside an owner
  // database session like tests/costbook-cost-items.rls.integration.ts.
  const suffix = label === "A" ? "5" : "6";
  await runWithDatabaseSession(appClient, { userId, orgId, role: "owner" }, async () => {
    const division = await prisma.division.create({
      data: { id: `56000000-0000-0000-0000-0000000000${suffix}1`, orgId, code: `DIV-${label}`, name: `Division ${label}` },
    });
    const category = await prisma.category.create({
      data: { id: `56000000-0000-0000-0000-0000000000${suffix}2`, divisionId: division.id, code: `CAT-${label}`, name: `Category ${label}` },
    });
    const subcategory = await prisma.subcategory.create({
      data: { id: `56000000-0000-0000-0000-0000000000${suffix}3`, categoryId: category.id, code: `SUB-${label}`, name: `Subcategory ${label}` },
    });
    await prisma.costItem.create({
      data: {
        id: `56000000-0000-0000-0000-0000000000${label === "A" ? "71" : "81"}`,
        orgId,
        subcategoryId: subcategory.id,
        code: `WIN-${label}`,
        name: `Org ${label} Window Item`,
        unitOfMeasure: "EA",
        notes: "must never be selected by search",
      },
    });
  }, "cost-item-search-integration-test");
}

async function searchAs(userId: string, orgId: string, role: string, q: string) {
  let payload: unknown;
  const req = {
    query: { q },
    params: {},
    body: {},
    orgId,
    auth: { userId, orgId, role },
  };
  const res = {
    json: (value: unknown) => {
      payload = value;
    },
    status: () => res,
    send: () => undefined,
  };
  await costDatabaseController.search(req as never, res as never);
  return payload as Array<{ id: string; orgId: string | null; name: string; source?: string }>;
}

describe("cost-item search transaction split against live PostgreSQL (S094)", () => {
  beforeAll(async () => {
    await seedOrg(orgA, userA, "A");
    await seedOrg(orgB, userB, "B");
  });

  afterAll(async () => {
    await adminClient.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await adminClient.appUser.deleteMany({ where: { id: { in: [userA, userB] } } });
    await appClient.$disconnect();
    await adminClient.$disconnect();
  });

  it("returns only the actor org's rows plus shared reference rows", async () => {
    const resultsA = await searchAs(userA, orgA, "owner", "window");
    const orgRowsA = resultsA.filter((row) => row.source === undefined);
    expect(orgRowsA.map((row) => row.name)).toEqual(["Org A Window Item"]);
    expect(orgRowsA.every((row) => row.orgId === orgA)).toBe(true);
    expect(resultsA.some((row) => row.source === "knowledge-reference")).toBe(true);
    expect(resultsA.map((row) => row.name)).not.toContain("Org B Window Item");
  });

  it("successive tenants on the same process do not bleed into each other", async () => {
    const resultsB = await searchAs(userB, orgB, "owner", "window");
    expect(resultsB.filter((row) => row.source === undefined).map((row) => row.name)).toEqual([
      "Org B Window Item",
    ]);

    const resultsAAgain = await searchAs(userA, orgA, "owner", "window");
    expect(resultsAAgain.filter((row) => row.source === undefined).map((row) => row.name)).toEqual([
      "Org A Window Item",
    ]);
  });

  it("denies a role without costbook.read", async () => {
    await expect(searchAs(userA, orgA, "viewer", "window")).rejects.toThrow(
      "You do not have permission"
    );
  });
});
