// S081 pricing policy service against an in-memory Prisma fake (RLS and
// trigger behavior are integration-tested in
// pricing-policy.rls.integration.ts). Covers precedence incl. legacy
// fallback, one-active invariant, version monotonicity, effective-date
// resolution, rollback-as-new-version, bounds, roles, explicit-apply
// snapshot, and no-auto-apply.
type Row = Record<string, any>;

const state: {
  policies: Row[];
  audits: Row[];
  organization: Row;
  estimate: Row;
  seq: number;
} = {
  policies: [],
  audits: [],
  organization: { id: "org-1", defaultMarkupPercent: null },
  estimate: {},
  seq: 0,
};

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      if ("not" in value) return row[key] !== value.not;
      return true;
    }
    return row[key] === value;
  });
}

function sorted(rows: Row[], orderBy: any): Row[] {
  const specs = (Array.isArray(orderBy) ? orderBy : [orderBy]).filter(Boolean);
  return [...rows].sort((a, b) => {
    for (const spec of specs) {
      const [field, dir] = Object.entries(spec)[0] as [string, string];
      const av = a[field] instanceof Date ? a[field].getTime() : a[field];
      const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
      if (av !== bv) return (av < bv ? -1 : 1) * (dir === "desc" ? -1 : 1);
    }
    return 0;
  });
}

const mockPrisma: any = {
  organizationPricingPolicy: {
    findMany: jest.fn(async ({ where, orderBy, take }: any = {}) => {
      const rows = sorted(state.policies.filter((row) => matches(row, where)), orderBy);
      return take ? rows.slice(0, take) : rows;
    }),
    findFirst: jest.fn(async ({ where, orderBy }: any = {}) => {
      const rows = sorted(state.policies.filter((row) => matches(row, where)), orderBy);
      return rows[0] ?? null;
    }),
    create: jest.fn(async ({ data }: any) => {
      const row = {
        id: `policy-${++state.seq}`,
        status: "draft",
        markupPct: null,
        targetMarginPct: null,
        overheadPct: 0,
        supersedesId: null,
        rollbackOfId: null,
        activatedAt: null,
        supersededAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      };
      state.policies.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const row = state.policies.find((candidate) => candidate.id === where.id);
      Object.assign(row!, data, { updatedAt: new Date() });
      return row;
    }),
  },
  organizationPricingPolicyAudit: {
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `audit-${++state.seq}`, createdAt: new Date(), ...data };
      state.audits.push(row);
      return row;
    }),
    findMany: jest.fn(async ({ where, take }: any = {}) => {
      const rows = state.audits.filter((row) => matches(row, where)).reverse();
      return take ? rows.slice(0, take) : rows;
    }),
  },
  organization: {
    findUnique: jest.fn(async () => state.organization),
  },
  estimate: {
    findFirst: jest.fn(async ({ where }: any = {}) =>
      matches(state.estimate, where)
        ? { ...state.estimate, lineItems: state.estimate.lineItems ?? [] }
        : null,
    ),
    update: jest.fn(async ({ data }: any) => {
      Object.assign(state.estimate, data);
      return { ...state.estimate };
    }),
  },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));

import { PricingPolicyService } from "../modules/pricing-policy/service";
import { resolveGoverningPolicy } from "../modules/pricing-policy/types";
import { EstimateEngineService } from "../modules/estimate-engine/service";

const owner = { userId: "user-owner", orgId: "org-1", role: "owner" };
const admin = { userId: "user-admin", orgId: "org-1", role: "admin" };
const dispatcher = { userId: "user-disp", orgId: "org-1", role: "dispatcher" };
const technician = { userId: "user-tech", orgId: "org-1", role: "technician" };

let now = new Date("2026-12-23T12:00:00Z");
const service = new PricingPolicyService({ now: () => now });

function seedEstimate(overrides: Row = {}) {
  state.estimate = {
    id: "estimate-1",
    orgId: "org-1",
    projectId: "project-1",
    version: 1,
    status: "draft",
    overheadPct: 0,
    profitPct: 0,
    targetMarginPct: null,
    subtotalCost: 1000,
    totalPrice: 1000,
    taxPct: 0,
    taxAmount: 0,
    pricingBasis: "catalog",
    statedTotal: null,
    appliedPricingPolicyId: null,
    appliedPricingPolicyVersion: null,
    appliedPricingMode: null,
    appliedMarkupPct: null,
    appliedTargetMarginPct: null,
    appliedOverheadPct: null,
    appliedPricingPolicyAt: null,
    lineItems: [{ id: "line-1", lineCost: 1000, taxable: false }],
    ...overrides,
  };
}

beforeEach(() => {
  state.policies = [];
  state.audits = [];
  state.seq = 0;
  state.organization = { id: "org-1", defaultMarkupPercent: null };
  now = new Date("2026-12-23T12:00:00Z");
  seedEstimate();
  jest.clearAllMocks();
});

describe("resolveGoverningPolicy", () => {
  const row = (version: number, effectiveFrom: string, extra: Row = {}) => ({
    id: `p${version}`,
    version,
    status: "superseded",
    effectiveFrom: new Date(effectiveFrom),
    activatedAt: new Date("2026-01-01T00:00:00Z"),
    supersededAt: new Date("2026-12-01T00:00:00Z"),
    ...extra,
  });

  it("latest effectiveFrom not in the future wins; ties break by version", () => {
    const rows = [
      row(1, "2026-01-01T00:00:00Z"),
      row(2, "2026-06-01T00:00:00Z"),
      row(3, "2026-06-01T00:00:00Z"),
      row(4, "2027-01-01T00:00:00Z", { status: "active", supersededAt: null }),
    ];
    expect(resolveGoverningPolicy(rows, now)?.version).toBe(3);
    expect(resolveGoverningPolicy(rows, new Date("2027-01-02T00:00:00Z"))?.version).toBe(4);
  });

  it("a version superseded before its effective date never governs; drafts never govern", () => {
    const rows = [
      row(1, "2026-01-01T00:00:00Z"),
      row(2, "2027-01-01T00:00:00Z", { supersededAt: new Date("2026-12-01T00:00:00Z") }),
      row(3, "2026-06-01T00:00:00Z", { status: "draft", activatedAt: null, supersededAt: null }),
    ];
    expect(resolveGoverningPolicy(rows, new Date("2027-06-01T00:00:00Z"))?.version).toBe(1);
  });
});

describe("suggestion precedence", () => {
  it("no policy and no legacy default: source none (Dec 11 0% start untouched)", async () => {
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({
      source: "none",
      policy: null,
      suggestion: null,
    });
  });

  it("legacy default is the fallback suggestion when no policy governs", async () => {
    state.organization.defaultMarkupPercent = 18;
    await expect(service.getSuggestion(dispatcher)).resolves.toMatchObject({
      source: "legacy",
      suggestion: { mode: "markup", markupPct: 18, policyId: null },
    });
  });

  it("a draft policy does not govern; activation switches the source to policy", async () => {
    state.organization.defaultMarkupPercent = 18;
    const draft = await service.createPolicy(owner, { mode: "markup", markupPct: 25, overheadPct: 10 });
    expect(draft).toMatchObject({ version: 1, status: "draft" });
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({ source: "legacy" });

    const active = await service.activatePolicy(admin, draft.id);
    expect(active).toMatchObject({ status: "active", version: 1 });
    await expect(service.getSuggestion(dispatcher)).resolves.toMatchObject({
      source: "policy",
      suggestion: { mode: "markup", markupPct: 25, overheadPct: 10, policyId: draft.id, policyVersion: 1 },
    });
  });
});

describe("versioning, one-active, audit, rollback", () => {
  it("versions are monotonic, exactly one active, every step audited", async () => {
    const v1 = await service.createPolicy(owner, { mode: "markup", markupPct: 20, activate: true });
    const v2 = await service.createPolicy(owner, {
      mode: "targetMargin",
      targetMarginPct: 30,
      overheadPct: 5,
      activate: true,
    });
    expect([v1.version, v2.version]).toEqual([1, 2]);
    const versions = await service.listVersions(owner);
    expect(versions.filter((v) => v.status === "active")).toHaveLength(1);
    expect(versions.find((v) => v.version === 1)?.status).toBe("superseded");
    expect(v2.supersedesId).toBe(v1.id);
    expect(state.audits.map((a) => a.action)).toEqual([
      "create",
      "activate",
      "create",
      "supersede",
      "activate",
    ]);
    const audit = await service.listAudit(owner);
    expect(audit[0]).toMatchObject({ action: "activate", toVersion: 2, actorRole: "owner" });
  });

  it("future-dated activation holds the active slot but does not displace the suggestion until its date", async () => {
    await service.createPolicy(owner, { mode: "markup", markupPct: 20, activate: true });
    const future = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 40,
      effectiveFrom: "2027-02-01T00:00:00Z",
      activate: true,
    });
    expect(future.status).toBe("active");
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({
      source: "policy",
      suggestion: { markupPct: 20, policyVersion: 1 },
    });
    now = new Date("2027-02-02T00:00:00Z");
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({
      suggestion: { markupPct: 40, policyVersion: 2 },
    });
  });

  it("rollback copies prior values into a new version; history is not rewritten", async () => {
    const v1 = await service.createPolicy(owner, { mode: "markup", markupPct: 20, overheadPct: 8, activate: true });
    await service.createPolicy(owner, { mode: "markup", markupPct: 35, activate: true });
    const rolled = await service.rollbackPolicy(admin, v1.id);
    expect(rolled).toMatchObject({
      version: 3,
      status: "active",
      markupPct: 20,
      overheadPct: 8,
      rollbackOfId: v1.id,
    });
    const versions = await service.listVersions(owner);
    expect(versions.find((v) => v.id === v1.id)?.status).toBe("superseded");
    expect(versions.filter((v) => v.status === "active")).toHaveLength(1);
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({
      suggestion: { markupPct: 20, policyVersion: 3 },
    });
    expect(state.audits.map((a) => a.action)).toContain("rollback");
  });

  it("refuses rollback of draft/active, activation of non-draft, foreign ids, and pre-governing effective dates", async () => {
    const v1 = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 20,
      effectiveFrom: "2026-12-01T00:00:00Z",
      activate: true,
    });
    await expect(service.rollbackPolicy(owner, v1.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.activatePolicy(owner, v1.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.activatePolicy(owner, "policy-foreign")).rejects.toMatchObject({ statusCode: 404 });
    const draft = await service.createPolicy(owner, { mode: "markup", markupPct: 10 });
    await expect(service.rollbackPolicy(owner, draft.id)).rejects.toMatchObject({ statusCode: 409 });
    const stale = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 15,
      effectiveFrom: "2026-11-01T00:00:00Z",
    });
    await expect(service.activatePolicy(owner, stale.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rejects activating an older draft at the governing instant (version tie-break), allows a newer one", async () => {
    const older = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 10,
      effectiveFrom: "2026-12-01T00:00:00Z",
    });
    const governing = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 22,
      effectiveFrom: "2026-12-01T00:00:00Z",
      activate: true,
    });
    // Equal effectiveFrom, lower version: activation would succeed yet
    // resolution keeps picking the superseded higher version.
    await expect(service.activatePolicy(owner, older.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({
      suggestion: { markupPct: 22, policyVersion: governing.version },
    });
    // Equal effectiveFrom, higher version governs and stays valid.
    const newer = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 30,
      effectiveFrom: "2026-12-01T00:00:00Z",
    });
    await expect(service.activatePolicy(owner, newer.id)).resolves.toMatchObject({ status: "active" });
    await expect(service.getSuggestion(owner)).resolves.toMatchObject({
      suggestion: { markupPct: 30, policyVersion: newer.version },
    });
  });
});

describe("bounds and roles", () => {
  it.each([
    [{ mode: "markup", markupPct: -1 }, "negative markup"],
    [{ mode: "markup", markupPct: 20, overheadPct: -5 }, "negative overhead"],
    [{ mode: "targetMargin", targetMarginPct: 100 }, "margin at 100"],
    [{ mode: "targetMargin", targetMarginPct: -1 }, "negative margin"],
    [{ mode: "markup" }, "missing markup"],
    [{ mode: "markup", markupPct: 20, targetMarginPct: 30 }, "both values"],
    [{ mode: "markup", markupPct: 1000 }, "markup beyond Decimal(5,2)"],
    [{ mode: "targetMargin", targetMarginPct: 99.995 }, "margin rounds to 100.00 in numeric(5,2)"],
    [{ mode: "targetMargin", targetMarginPct: 99.999 }, "margin rounds to 100.00 in numeric(5,2)"],
    [{ mode: "markup", markupPct: 999.995 }, "markup rounds beyond Decimal(5,2)"],
    [{ mode: "markup", markupPct: 20, overheadPct: 999.995 }, "overhead rounds beyond Decimal(5,2)"],
  ] as const)("rejects %j (%s) with 400", async (input, _label) => {
    await expect(service.createPolicy(owner, input as never)).rejects.toMatchObject({ statusCode: 400 });
    expect(state.policies).toHaveLength(0);
  });

  it("stores percents at numeric(5,2) precision (99.994 margin is 99.99, never a rounded CHECK trip)", async () => {
    const policy = await service.createPolicy(owner, {
      mode: "targetMargin",
      targetMarginPct: 99.994,
      overheadPct: 5.123,
    });
    expect(policy).toMatchObject({ targetMarginPct: 99.99, overheadPct: 5.12 });
  });

  it("owner/admin write; dispatcher reads suggestion only; technician has no surface", async () => {
    const v1 = await service.createPolicy(admin, { mode: "markup", markupPct: 20, activate: true });
    await expect(service.createPolicy(dispatcher, { mode: "markup", markupPct: 1 })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.activatePolicy(dispatcher, v1.id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.rollbackPolicy(technician, v1.id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.listVersions(dispatcher)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.listAudit(dispatcher)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getSuggestion(technician)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getSuggestion(dispatcher)).resolves.toMatchObject({ source: "policy" });
  });
});

describe("explicit apply only", () => {
  it("activation mutates no estimate; explicit apply snapshots version and values", async () => {
    const v1 = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 25,
      overheadPct: 10,
      activate: true,
    });
    // No auto-apply: the draft is byte-identical after activation.
    expect(state.estimate).toMatchObject({ profitPct: 0, overheadPct: 0, appliedPricingPolicyId: null });

    const applied = await service.applyToEstimate(dispatcher, "estimate-1", v1.id);
    expect(applied).toMatchObject({
      profitPct: 25,
      overheadPct: 10,
      appliedPricingPolicyId: v1.id,
      appliedPricingPolicyVersion: 1,
      appliedPricingMode: "markup",
      appliedMarkupPct: 25,
      appliedOverheadPct: 10,
    });
    // 1000 cost + 10% overhead = 1100; +25% markup = 1375.
    expect(applied.totalPrice).toBe(1375);

    // A later policy change leaves the priced draft untouched.
    await service.createPolicy(owner, { mode: "markup", markupPct: 50, activate: true });
    expect(state.estimate).toMatchObject({ profitPct: 25, overheadPct: 10, totalPrice: 1375 });
  });

  it("target-margin apply sets margin mode and clears markup", async () => {
    const v1 = await service.createPolicy(owner, {
      mode: "targetMargin",
      targetMarginPct: 20,
      overheadPct: 0,
      activate: true,
    });
    const applied = await service.applyToEstimate(owner, "estimate-1", v1.id);
    expect(applied).toMatchObject({
      profitPct: 0,
      targetMarginPct: 20,
      appliedTargetMarginPct: 20,
      appliedMarkupPct: null,
    });
    expect(applied.totalPrice).toBe(1250);
  });

  it("stale suggestion and non-draft estimates are refused 409; technician cannot apply", async () => {
    const v1 = await service.createPolicy(owner, { mode: "markup", markupPct: 25, activate: true });
    await service.createPolicy(owner, { mode: "markup", markupPct: 30, activate: true });
    await expect(service.applyToEstimate(owner, "estimate-1", v1.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.applyToEstimate(technician, "estimate-1", v1.id)).rejects.toMatchObject({ statusCode: 403 });
    seedEstimate({ status: "ready" });
    const governing = (await service.getSuggestion(owner)).policy!;
    await expect(service.applyToEstimate(owner, "estimate-1", governing.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("manual pricing after apply clears the snapshot (manual records no policy)", async () => {
    const v1 = await service.createPolicy(owner, { mode: "markup", markupPct: 25, activate: true });
    await service.applyToEstimate(owner, "estimate-1", v1.id);
    expect(state.estimate.appliedPricingPolicyId).toBe(v1.id);
    const engine = new EstimateEngineService();
    await engine.setPricingMode({ estimateId: "estimate-1", orgId: "org-1", mode: "markup", markupPct: 15 });
    expect(state.estimate).toMatchObject({ profitPct: 15, appliedPricingPolicyId: null, appliedMarkupPct: null });
  });

  it("tax-only save resending unchanged overhead keeps the snapshot; changed overhead clears it", async () => {
    const v1 = await service.createPolicy(owner, {
      mode: "markup",
      markupPct: 25,
      overheadPct: 10,
      activate: true,
    });
    await service.applyToEstimate(owner, "estimate-1", v1.id);
    const engine = new EstimateEngineService();
    // Builder overhead/tax save always sends both fields.
    await engine.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", overheadPct: 10, taxPct: 6 });
    expect(state.estimate).toMatchObject({
      overheadPct: 10,
      taxPct: 6,
      appliedPricingPolicyId: v1.id,
      appliedOverheadPct: 10,
    });
    await engine.updateEstimate({ estimateId: "estimate-1", orgId: "org-1", overheadPct: 12, taxPct: 6 });
    expect(state.estimate).toMatchObject({
      overheadPct: 12,
      appliedPricingPolicyId: null,
      appliedOverheadPct: null,
    });
  });
});
