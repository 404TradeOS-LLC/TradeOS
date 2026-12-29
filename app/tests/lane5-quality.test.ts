import * as fs from "fs";
import * as path from "path";
import { sanitizeLogMeta } from "../backend/logging";
import { requireRoles } from "../backend/requestContext";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("lane5 quality/security/perf sweep", () => {
  it("redacts OAuth state/signature/session query values", () => {
    expect(
      sanitizeLogMeta({ url: "/cb?code=abc&state=xyz&signature=s1&session=s2&orgId=org-1" })
    ).toEqual({ url: "/cb?code=[REDACTED]&state=[REDACTED]&signature=[REDACTED]&session=[REDACTED]&orgId=org-1" });
  });

  it("requireRoles owner/admin rejects dispatcher and estimator", () => {
    for (const role of ["dispatcher", "estimator", "technician", "viewer"]) {
      const req = { auth: { role, orgId: "org-1", userId: "u1" } } as never;
      expect(() => requireRoles(req, ["owner", "admin"])).toThrow(/permission/i);
    }
    for (const role of ["owner", "admin"]) {
      const req = { auth: { role, orgId: "org-1", userId: "u1" } } as never;
      expect(requireRoles(req, ["owner", "admin"]).role).toBe(role);
    }
  });

  it("money/policy/flag writes are owner/admin gated, not requireOrgAdmin", () => {
    expect(read("backend/controllers/billing.controller.ts")).toContain('requireRoles(req, ["owner", "admin"])');
    expect(read("backend/controllers/billing.controller.ts")).not.toContain("requireOrgAdmin(req)");
    const athena = read("backend/controllers/athena.controller.ts");
    expect(athena).toMatch(/updateOrganizationPolicy[\s\S]{0,300}requireRoles\(req, \["owner", "admin"\]\)/);
    // The feature-flag write endpoint was deleted with the caller-less
    // intelligence surface (#1708); no flag write remains to gate.
    const intel = read("backend/controllers/intelligence.controller.ts");
    expect(intel).not.toMatch(/upsertFeatureFlag/);
  });

  it("brand URLs reject non-https schemes", () => {
    const src = read("backend/controllers/brandStudio.controller.ts");
    expect(src).toContain("safeUrlField");
    expect(src).toContain('startsWith("https://")');
    expect(src).not.toMatch(/logoUrl: stringField/);
  });

  it("customer list and athena alerts are capped by default", () => {
    const crm = read("modules/crm/service.ts");
    expect(crm).toContain("? CUSTOMER_LIST_DEFAULT_LIMIT");
    expect(crm).toContain("take: limit,");
    expect(read("modules/athena-observability/alerts.ts")).toContain("take: 200,");
  });

  it("athena costbook provider pages materials instead of loading all", () => {
    const src = read("modules/athena-context-engine/providers/costbookProvider.ts");
    expect(src).not.toContain("costbookService.listMaterials(auth)");
    expect(src).toContain("listMaterialsPage(input.orgId, { limit: COSTBOOK_ITEM_LIMIT");
  });
});
