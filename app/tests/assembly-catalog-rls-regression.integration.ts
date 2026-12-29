import { PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { runWithDatabaseSession } from "../db/requestSession";
import type { SupportedRole } from "../domain";

/**
 * RLS regression coverage for the assembly-catalog tables (issue #518):
 * `assemblies`, `assembly_items`, and their Cost Item components.
 *
 * `costbook-assemblies.rls.integration.ts` already proves tenant-scoped
 * reads, read-only create denial, same-org composition, cross-org component
 * rejection, atomic install/upgrade, and mapping-reuse isolation. This
 * suite covers the write paths that suite does not reach:
 *
 * - UPDATE/DELETE of assemblies and assembly_items, cross-org and by a
 *   read-only (technician) role;
 * - org reassignment of an owned assembly (WITH CHECK must refuse it);
 * - assembly_items visibility for a foreign tenant;
 * - child-assembly composition (same-org allowed, foreign child refused);
 * - inserting a component into a foreign parent, and by a technician;
 * - NULL-org assemblies staying invisible to every tenant (the schema's
 *   documented reason a shared cross-tenant template library cannot exist
 *   under the current RLS model).
 *
 * Live-DB only: run via `npm run test:integration`, which provisions a
 * disposable PostgreSQL and sets TEST_DATABASE_URL /
 * TEST_DATABASE_ADMIN_URL. Mocked Prisma cannot prove RLS.
 */

const appClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_URL") } } });
const adminClient = new PrismaClient({ datasources: { db: { url: required("TEST_DATABASE_ADMIN_URL") } } });

const orgA = "518a0000-0000-0000-0000-000000000001";
const orgB = "518b0000-0000-0000-0000-000000000002";
const ownerA = "518a0000-0000-0000-0000-000000000011";
const techA = "518a0000-0000-0000-0000-000000000012";
const ownerB = "518b0000-0000-0000-0000-000000000021";
const divisionA = "518a0000-0000-0000-0000-000000000031";
const divisionB = "518b0000-0000-0000-0000-000000000032";
const categoryA = "518a0000-0000-0000-0000-000000000041";
const categoryB = "518b0000-0000-0000-0000-000000000042";
const subA = "518a0000-0000-0000-0000-000000000051";
const subB = "518b0000-0000-0000-0000-000000000052";
const itemA = "518a0000-0000-0000-0000-000000000061";
const itemB = "518b0000-0000-0000-0000-000000000062";
const assemblyA = "518a0000-0000-0000-0000-000000000071";
const assemblyB = "518b0000-0000-0000-0000-000000000072";
const childA = "518a0000-0000-0000-0000-000000000073";
const childB = "518b0000-0000-0000-0000-000000000074";
const nullOrgAssembly = "518c0000-0000-0000-0000-000000000075";
const assemblyItemA = "518a0000-0000-0000-0000-000000000081";

function inSession<T>(userId: string, orgId: string, role: SupportedRole, operation: () => Promise<T>) {
  return runWithDatabaseSession(appClient, { userId, orgId, role }, operation, "assembly-catalog-rls-regression-test");
}

describe("assembly catalog RLS regression (issue #518)", () => {
  beforeAll(async () => {
    await adminClient.organization.createMany({
      data: [{ id: orgA, name: "Catalog RLS A" }, { id: orgB, name: "Catalog RLS B" }],
    });
    await adminClient.appUser.createMany({
      data: [
        { id: ownerA, authSubject: "catalog-rls-owner-a", email: "catalog-rls-owner-a@example.com" },
        { id: techA, authSubject: "catalog-rls-tech-a", email: "catalog-rls-tech-a@example.com" },
        { id: ownerB, authSubject: "catalog-rls-owner-b", email: "catalog-rls-owner-b@example.com" },
      ],
    });
    await adminClient.organizationMembership.createMany({
      data: [
        { orgId: orgA, userId: ownerA, role: "owner", status: "active" },
        { orgId: orgA, userId: techA, role: "technician", status: "active" },
        { orgId: orgB, userId: ownerB, role: "owner", status: "active" },
      ],
    });

    await inSession(ownerA, orgA, "owner", () => prisma.division.create({ data: { id: divisionA, orgId: orgA, code: "A", name: "A" } }));
    await inSession(ownerB, orgB, "owner", () => prisma.division.create({ data: { id: divisionB, orgId: orgB, code: "B", name: "B" } }));
    await inSession(ownerA, orgA, "owner", () => prisma.category.create({ data: { id: categoryA, divisionId: divisionA, code: "A", name: "A" } }));
    await inSession(ownerB, orgB, "owner", () => prisma.category.create({ data: { id: categoryB, divisionId: divisionB, code: "B", name: "B" } }));
    await inSession(ownerA, orgA, "owner", () => prisma.subcategory.create({ data: { id: subA, categoryId: categoryA, code: "A", name: "A" } }));
    await inSession(ownerB, orgB, "owner", () => prisma.subcategory.create({ data: { id: subB, categoryId: categoryB, code: "B", name: "B" } }));
    await inSession(ownerA, orgA, "owner", () => prisma.costItem.create({
      data: { id: itemA, orgId: orgA, subcategoryId: subA, code: "CAT-ITEM-A", name: "Item A", unitOfMeasure: "EA" },
    }));
    await inSession(ownerB, orgB, "owner", () => prisma.costItem.create({
      data: { id: itemB, orgId: orgB, subcategoryId: subB, code: "CAT-ITEM-B", name: "Item B", unitOfMeasure: "EA" },
    }));
    await inSession(ownerA, orgA, "owner", () => prisma.assembly.createMany({
      data: [
        { id: assemblyA, orgId: orgA, code: "CAT-ASM-A", name: "Assembly A", unitOfMeasure: "EA", isTemplate: true },
        { id: childA, orgId: orgA, code: "CAT-CHILD-A", name: "Child A", unitOfMeasure: "EA" },
      ],
    }));
    await inSession(ownerB, orgB, "owner", () => prisma.assembly.createMany({
      data: [
        { id: assemblyB, orgId: orgB, code: "CAT-ASM-B", name: "Assembly B", unitOfMeasure: "EA", isTemplate: true },
        { id: childB, orgId: orgB, code: "CAT-CHILD-B", name: "Child B", unitOfMeasure: "EA" },
      ],
    }));
    await inSession(ownerA, orgA, "owner", () => prisma.assemblyItem.create({
      data: { id: assemblyItemA, assemblyId: assemblyA, costItemId: itemA, quantityPerUnit: 2, sortOrder: 1 },
    }));
    // Seeded by the admin client only: no tenant session may create or see it.
    await adminClient.assembly.create({
      data: { id: nullOrgAssembly, orgId: null, code: "CAT-ASM-NULL-ORG", name: "Null-org assembly", unitOfMeasure: "EA", isTemplate: true },
    });
  });

  afterAll(async () => {
    await adminClient.assembly.deleteMany({ where: { id: nullOrgAssembly } });
    await adminClient.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
    await appClient.$disconnect();
    await adminClient.$disconnect();
  });

  it("hides assembly_items from a foreign tenant while the owning tenant reads them", async () => {
    const foreign = await inSession(ownerB, orgB, "owner", () =>
      prisma.assemblyItem.findMany({ where: { assemblyId: assemblyA } }));
    expect(foreign).toEqual([]);

    const own = await inSession(techA, orgA, "technician", () =>
      prisma.assemblyItem.findMany({ where: { assemblyId: assemblyA } }));
    expect(own.map((row) => row.id)).toContain(assemblyItemA);
  });

  it("refuses cross-org and read-only UPDATE/DELETE on assemblies, leaving the row intact", async () => {
    const foreignUpdate = await inSession(ownerB, orgB, "owner", () =>
      prisma.assembly.updateMany({ where: { id: assemblyA }, data: { name: "Hijacked" } }));
    expect(foreignUpdate).toEqual({ count: 0 });

    const foreignDelete = await inSession(ownerB, orgB, "owner", () =>
      prisma.assembly.deleteMany({ where: { id: assemblyA } }));
    expect(foreignDelete).toEqual({ count: 0 });

    const techUpdate = await inSession(techA, orgA, "technician", () =>
      prisma.assembly.updateMany({ where: { id: assemblyA }, data: { name: "Tech edit" } }));
    expect(techUpdate).toEqual({ count: 0 });

    const techDelete = await inSession(techA, orgA, "technician", () =>
      prisma.assembly.deleteMany({ where: { id: assemblyA } }));
    expect(techDelete).toEqual({ count: 0 });

    const intact = await adminClient.assembly.findUnique({ where: { id: assemblyA } });
    expect(intact).toMatchObject({ orgId: orgA, name: "Assembly A" });
  });

  it("refuses reassigning an owned assembly to another organization", async () => {
    await expect(inSession(ownerA, orgA, "owner", () =>
      prisma.assembly.updateMany({ where: { id: assemblyA }, data: { orgId: orgB } }),
    )).rejects.toThrow(/row-level security/i);

    const intact = await adminClient.assembly.findUnique({ where: { id: assemblyA } });
    expect(intact?.orgId).toBe(orgA);
  });

  it("refuses cross-org and read-only UPDATE/DELETE on assembly_items", async () => {
    const foreignUpdate = await inSession(ownerB, orgB, "owner", () =>
      prisma.assemblyItem.updateMany({ where: { id: assemblyItemA }, data: { quantityPerUnit: 99 } }));
    expect(foreignUpdate).toEqual({ count: 0 });

    const foreignDelete = await inSession(ownerB, orgB, "owner", () =>
      prisma.assemblyItem.deleteMany({ where: { id: assemblyItemA } }));
    expect(foreignDelete).toEqual({ count: 0 });

    const techUpdate = await inSession(techA, orgA, "technician", () =>
      prisma.assemblyItem.updateMany({ where: { id: assemblyItemA }, data: { quantityPerUnit: 99 } }));
    expect(techUpdate).toEqual({ count: 0 });

    const techDelete = await inSession(techA, orgA, "technician", () =>
      prisma.assemblyItem.deleteMany({ where: { id: assemblyItemA } }));
    expect(techDelete).toEqual({ count: 0 });

    const intact = await adminClient.assemblyItem.findUnique({ where: { id: assemblyItemA } });
    expect(Number(intact?.quantityPerUnit)).toBe(2);
  });

  it("refuses component inserts into a foreign parent and by a read-only role", async () => {
    await expect(inSession(ownerB, orgB, "owner", () => prisma.assemblyItem.create({
      data: { assemblyId: assemblyA, costItemId: itemB, quantityPerUnit: 1 },
    }))).rejects.toBeTruthy();

    await expect(inSession(techA, orgA, "technician", () => prisma.assemblyItem.create({
      data: { assemblyId: assemblyA, costItemId: itemA, quantityPerUnit: 1 },
    }))).rejects.toBeTruthy();
  });

  it("allows a same-org child assembly and refuses a foreign child assembly", async () => {
    const row = await inSession(ownerA, orgA, "owner", () => prisma.assemblyItem.create({
      data: { assemblyId: assemblyA, childAssemblyId: childA, quantityPerUnit: 1, sortOrder: 2 },
    }));
    expect(row.childAssemblyId).toBe(childA);

    await expect(inSession(ownerA, orgA, "owner", () => prisma.assemblyItem.create({
      data: { assemblyId: assemblyA, childAssemblyId: childB, quantityPerUnit: 1, sortOrder: 3 },
    }))).rejects.toBeTruthy();
  });

  it("keeps NULL-org assemblies invisible to every tenant", async () => {
    for (const [userId, orgId, role] of [
      [ownerA, orgA, "owner"],
      [techA, orgA, "technician"],
      [ownerB, orgB, "owner"],
    ] as const) {
      const visible = await inSession(userId, orgId, role, () =>
        prisma.assembly.findFirst({ where: { id: nullOrgAssembly } }));
      expect(visible).toBeNull();
    }
  });
});

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for assembly catalog RLS regression tests`);
  return value;
}
