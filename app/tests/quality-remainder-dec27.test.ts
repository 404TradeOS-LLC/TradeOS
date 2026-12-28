import fs from "node:fs";
import path from "node:path";

// Lane-5 quality remainder (2026-12-27), deduped against draft PRs
// #1633 (a11y focus/contrast/labels/touch), #1628 (44px auth targets),
// #1634 (lane-5 quality) and #1625 (a11y static guard). Copper-as-text
// (3.48:1) and default 44px targets are covered by #1633/#1628; the
// remaining items pinned here are the project-detail payload narrowing
// and the tenant-index schema declarations.
const controller = fs.readFileSync(
  path.join(__dirname, "../backend/controllers/projects.controller.ts"),
  "utf8"
);
const schema = fs.readFileSync(path.join(__dirname, "../prisma/schema.prisma"), "utf8");

describe("project-detail payload narrowing", () => {
  it("does not fetch proposal/contract signatures or contract terms/snapshot", () => {
    expect(controller).toContain(
      "omit: { signatureDataUrl: true, signatureIpReported: true, signatureUserAgentReported: true, idempotencyHash: true }"
    );
    expect(controller).toContain(
      "omit: { signatureDataUrl: true, signatureIpReported: true, signatureUserAgentReported: true, termsText: true, snapshotJson: true }"
    );
  });

  it("restores the omitted keys as null so the payload shape is unchanged", () => {
    expect(controller).toContain("signatureDataUrl: null,");
    expect(controller).toContain("termsText: null,");
    expect(controller).toContain("snapshotJson: null,");
    expect(controller).toContain("idempotencyHash: null,");
  });
});

describe("tenant index schema declarations", () => {
  // These indexes already exist in the database (created by the RLS and
  // customer-deleted-at migrations); declaring them in the schema stops
  // a future migrate diff from proposing to drop them. No new migration.
  // Each declaration is anchored to its own model block: a declaration
  // moved onto the wrong model (wrong table) must fail, not pass on a
  // schema-wide substring match.
  function modelBlock(model: string): string {
    const match = schema.match(new RegExp(`^model ${model} \\{[\\s\\S]*?^\\}`, "m"));
    if (!match) throw new Error(`model ${model} not found in schema.prisma`);
    return match[0];
  }

  it.each([
    ["Supplier", '@@index([orgId], map: "idx_suppliers_org")'],
    ["Subcontractor", '@@index([orgId], map: "idx_subcontractors_org")'],
    ["Customer", '@@index([orgId], map: "idx_customers_org")'],
    ["Customer", '@@index([orgId, deletedAt], map: "idx_customers_org_deleted")'],
  ])("declares %s index %s on its own model", (model, declaration) => {
    expect(modelBlock(model)).toContain(declaration);
  });

  it("the declared indexes exist in committed migrations", () => {
    const rls = fs.readFileSync(
      path.join(__dirname, "../prisma/migrations/20260623180000_enable_org_rls/migration.sql"),
      "utf8"
    );
    expect(rls).toContain("create index if not exists idx_suppliers_org on suppliers(org_id)");
    expect(rls).toContain("create index if not exists idx_subcontractors_org on subcontractors(org_id)");
    expect(rls).toContain("create index if not exists idx_customers_org on customers(org_id)");
    const deleted = fs.readFileSync(
      path.join(__dirname, "../prisma/migrations/20260624090000_add_customer_deleted_at/migration.sql"),
      "utf8"
    );
    expect(deleted).toContain("create index idx_customers_org_deleted on customers(org_id, deleted_at)");
  });
});
