import {
  auditDocumentedProvenancePilot,
  isDocumentedProvenancePilotEnabled,
  type DocumentedProvenancePilotEntry,
} from "../modules/costbook/documentedProvenancePilot";
import {
  buildGovernedEstimateActionPlan,
  decideGovernedEstimateApply,
  isGovernedEstimateActionsEnabled,
} from "../modules/athena-tools/estimator/governedEstimateActionPlan";
import {
  evaluateOperationalCertification,
  isOperationalActionCertificationEnabled,
  requiredChecksFor,
  type OperationalCertificationEvidence,
  type OperationalToolDescriptor,
} from "../modules/athena-operational-certification/certification";

const NOW = new Date("2026-12-31T00:00:00.000Z");
const ON = { COSTBOOK_DOCUMENTED_PROVENANCE_PILOT_ENABLED: "true" };
const EST_ON = { ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED: "true" };
const CERT_ON = { ATHENA_OPERATIONAL_ACTION_CERTIFICATION_ENABLED: "true" };

describe("S085-S087 flags are dark by default and production-fenced", () => {
  it("only exact 'true' outside production enables each flag", () => {
    for (const env of [{}, { COSTBOOK_DOCUMENTED_PROVENANCE_PILOT_ENABLED: "1" }]) {
      expect(isDocumentedProvenancePilotEnabled(env)).toBe(false);
    }
    expect(isDocumentedProvenancePilotEnabled(ON)).toBe(true);
    expect(isDocumentedProvenancePilotEnabled({ ...ON, TRADEOS_ENVIRONMENT: "production" })).toBe(false);
    expect(isGovernedEstimateActionsEnabled(EST_ON)).toBe(true);
    expect(isGovernedEstimateActionsEnabled({ ...EST_ON, VERCEL_ENV: "production" })).toBe(false);
    expect(isOperationalActionCertificationEnabled(CERT_ON)).toBe(true);
    expect(isOperationalActionCertificationEnabled({})).toBe(false);
  });
});

const documentedEntry: DocumentedProvenancePilotEntry = {
  id: "pilot-1",
  kind: "item",
  name: "Example documented item",
  unitOfMeasure: "EA",
  priceCents: 1234,
  priceBasis: "published-benchmark",
  provenanceStatus: "documented",
  sourceName: "Example public benchmark",
  sourceIdentifier: "benchmark-2026-01",
  sourceLicense: "public-domain",
  sourceDate: "2026-01-15",
  retrievedAt: "2026-02-01T00:00:00.000Z",
  regionalBasis: "national",
  confidence: "high",
  reviewedBy: "Named Reviewer",
  reviewedAt: "2026-02-02T00:00:00.000Z",
};

describe("S085 documented provenance pilot audit", () => {
  it("empty pilot is not ready and names the licensed-source blocker", () => {
    const audit = auditDocumentedProvenancePilot([], { env: ON, now: NOW });
    expect(audit.pilotReady).toBe(false);
    expect(audit.blockers.join(" ")).toMatch(/authoritative\/licensed/);
  });

  it("complete entry is documented; pilot ready only while flag on", () => {
    const audit = auditDocumentedProvenancePilot([documentedEntry], { env: ON, now: NOW });
    expect(audit.verdicts[0]).toEqual({ id: "pilot-1", status: "documented", gaps: [] });
    expect(audit.pilotReady).toBe(true);
    const dark = auditDocumentedProvenancePilot([documentedEntry], { env: {}, now: NOW });
    expect(dark.pilotReady).toBe(false);
  });

  it("unknown license, zero price, future review, and duplicates fail closed", () => {
    const bad = auditDocumentedProvenancePilot(
      [
        { ...documentedEntry, sourceLicense: "unknown" },
        { ...documentedEntry, id: "pilot-2", priceCents: 0 },
        { ...documentedEntry, id: "pilot-3", reviewedAt: "2027-06-01T00:00:00.000Z" },
        { ...documentedEntry },
      ],
      { env: ON, now: NOW },
    );
    expect(bad.counts.documented).toBe(0);
    expect(bad.verdicts.every((v) => v.status === "unverified-legacy")).toBe(true);
    expect(bad.verdicts[0].gaps.join(" ")).toMatch(/sourceLicense/);
    expect(bad.verdicts[3].gaps.join(" ")).toMatch(/duplicate/);
    expect(bad.pilotReady).toBe(false);
  });

  it("placeholder never becomes documented; minimum size is enforced", () => {
    const audit = auditDocumentedProvenancePilot(
      [{ ...documentedEntry, provenanceStatus: "placeholder" }],
      { env: ON, now: NOW, minimumPilotSize: 5 },
    );
    expect(audit.verdicts[0].status).toBe("placeholder");
    expect(audit.pilotReady).toBe(false);
  });
});

const planInput = {
  orgId: "org-1",
  actorUserId: "user-1",
  estimateId: "estimate-1",
  expectedEstimateVersion: 3,
  lines: [
    {
      costbookRef: "item-1",
      description: "Documented line",
      quantity: 2,
      unitOfMeasure: "EA",
      unitPriceCents: 1000,
      provenanceStatus: "documented",
      explanation: "Priced from documented Costbook item-1.",
    },
  ],
};

describe("S086 governed estimate action plan", () => {
  it("documented priced plan totals in cents with a stable idempotency key", () => {
    const plan = buildGovernedEstimateActionPlan(planInput);
    expect(plan.totalCents).toBe(2000);
    expect(plan.applyableAfterApproval).toBe(true);
    expect(plan.approvalRequired).toBe(true);
    expect(buildGovernedEstimateActionPlan(planInput).idempotencyKey).toBe(plan.idempotencyKey);
  });

  it("unverified or unpriced lines are reviewable but never applyable", () => {
    const plan = buildGovernedEstimateActionPlan({
      ...planInput,
      lines: [
        { ...planInput.lines[0], provenanceStatus: "unverified-legacy" },
        { ...planInput.lines[0], costbookRef: "item-2", unitPriceCents: null },
      ],
    });
    expect(plan.applyableAfterApproval).toBe(false);
    expect(plan.totalCents).toBeNull();
    expect(plan.lines[0].blockers.join(" ")).toMatch(/unverified — reference data/);
    const decision = decideGovernedEstimateApply(plan, {
      env: EST_ON,
      permissionAllowed: true,
      approval: { approvedBy: "Billy", approvedAt: NOW.toISOString(), planHash: plan.planHash },
      estimateStatus: "draft",
      currentEstimateVersion: 3,
    });
    expect(decision).toMatchObject({ allowed: false, denial: "plan_not_applyable" });
  });

  it("apply gate denies flag-off, no permission, missing/mismatched approval, stale version, replay", () => {
    const plan = buildGovernedEstimateActionPlan(planInput);
    const base = {
      env: EST_ON,
      permissionAllowed: true,
      approval: { approvedBy: "Billy", approvedAt: NOW.toISOString(), planHash: plan.planHash },
      estimateStatus: "draft",
      currentEstimateVersion: 3,
    };
    expect(decideGovernedEstimateApply(plan, { ...base, env: {} }).denial).toBe("flag_disabled");
    expect(decideGovernedEstimateApply(plan, { ...base, permissionAllowed: false }).denial).toBe(
      "permission_denied",
    );
    expect(decideGovernedEstimateApply(plan, { ...base, approval: undefined }).denial).toBe(
      "approval_missing",
    );
    expect(
      decideGovernedEstimateApply(plan, {
        ...base,
        approval: { ...base.approval, planHash: "tampered" },
      }).denial,
    ).toBe("approval_plan_mismatch");
    expect(decideGovernedEstimateApply(plan, { ...base, estimateStatus: "sent" }).denial).toBe(
      "estimate_not_draft",
    );
    expect(decideGovernedEstimateApply(plan, { ...base, currentEstimateVersion: 4 }).denial).toBe(
      "estimate_version_stale",
    );
    expect(
      decideGovernedEstimateApply(plan, {
        ...base,
        appliedIdempotencyKeys: new Set([plan.idempotencyKey]),
      }).denial,
    ).toBe("already_applied");
    const allowed = decideGovernedEstimateApply(plan, base);
    expect(allowed.allowed).toBe(true);
    expect(allowed.applyRequest).toMatchObject({ estimateId: "estimate-1", totalCents: 2000 });
  });
});

const officeRead: OperationalToolDescriptor = {
  toolId: "tradeos.athena.tools.office.search-customers",
  category: "office",
  risk: "low",
  mutating: false,
  hasCompensation: false,
};
const fieldMutating: OperationalToolDescriptor = {
  toolId: "tradeos.athena.tools.field.update-job-status",
  category: "field",
  risk: "medium",
  mutating: true,
  hasCompensation: true,
};

function evidenceFor(tool: OperationalToolDescriptor): OperationalCertificationEvidence[] {
  return requiredChecksFor(tool).map((check) => ({
    toolId: tool.toolId,
    check,
    result: "pass" as const,
    evidenceRef: `run-${check}`,
    recordedAt: NOW.toISOString(),
  }));
}

describe("S087 operational action certification", () => {
  it("mutating tools require approval/retry/rollback; read-only low-risk do not", () => {
    expect(requiredChecksFor(fieldMutating)).toEqual(
      expect.arrayContaining(["approval", "execution", "event_audit", "retry", "denial", "rollback"]),
    );
    expect(requiredChecksFor(officeRead)).not.toContain("rollback");
  });

  it("full referenced evidence certifies only while the flag is on", () => {
    const evidence = [...evidenceFor(officeRead), ...evidenceFor(fieldMutating)];
    const report = evaluateOperationalCertification([officeRead, fieldMutating], evidence, {
      env: CERT_ON,
    });
    expect(report.allCertified).toBe(true);
    expect(report.counts).toEqual({ total: 2, certified: 2, uncertified: 0 });
    const dark = evaluateOperationalCertification([officeRead], evidenceFor(officeRead), { env: {} });
    expect(dark.allCertified).toBe(false);
    expect(dark.tools[0].certified).toBe(false);
  });

  it("missing, unreferenced, or failed evidence leaves the tool uncertified", () => {
    const partial = evidenceFor(fieldMutating).filter((e) => e.check !== "rollback");
    const report = evaluateOperationalCertification([fieldMutating], partial, { env: CERT_ON });
    expect(report.tools[0].missingChecks).toContain("rollback");
    expect(report.tools[0].certified).toBe(false);

    const unreferenced = evidenceFor(officeRead).map((e) => ({ ...e, evidenceRef: undefined }));
    expect(
      evaluateOperationalCertification([officeRead], unreferenced, { env: CERT_ON }).tools[0]
        .certified,
    ).toBe(false);

    const failed = [
      ...evidenceFor(officeRead),
      {
        toolId: officeRead.toolId,
        check: "denial" as const,
        result: "fail" as const,
        evidenceRef: "run-denial-fail",
        recordedAt: NOW.toISOString(),
      },
    ];
    const failedReport = evaluateOperationalCertification([officeRead], failed, { env: CERT_ON });
    expect(failedReport.tools[0].failedChecks).toContain("denial");
    expect(failedReport.tools[0].certified).toBe(false);
  });

  it("high-risk mutating tool without compensation is uncertifiable", () => {
    const tool: OperationalToolDescriptor = {
      toolId: "tradeos.athena.tools.dispatcher.assign-technician",
      category: "dispatch",
      risk: "high",
      mutating: true,
      hasCompensation: false,
    };
    const report = evaluateOperationalCertification([tool], evidenceFor(tool), { env: CERT_ON });
    expect(report.tools[0].certified).toBe(false);
    expect(report.tools[0].blockers.join(" ")).toMatch(/uncertifiable/);
  });
});

describe("review-hardening regressions", () => {
  it("S085 rejects impossible/non-ISO dates and every duplicate occurrence", () => {
    const impossible = auditDocumentedProvenancePilot(
      [{ ...documentedEntry, sourceDate: "2026-02-30", retrievedAt: "2026-03-03T00:00:00.000Z", reviewedAt: "2026-03-04T00:00:00.000Z" }],
      { env: ON, now: NOW },
    );
    expect(impossible.verdicts[0].status).toBe("unverified-legacy");
    const nonIso = auditDocumentedProvenancePilot(
      [{ ...documentedEntry, sourceDate: "1", retrievedAt: "2", reviewedAt: "3" }],
      { env: ON, now: NOW },
    );
    expect(nonIso.pilotReady).toBe(false);
    expect(nonIso.counts.documented).toBe(0);
    const dup = auditDocumentedProvenancePilot([documentedEntry, { ...documentedEntry }], {
      env: ON,
      now: NOW,
    });
    expect(dup.counts.documented).toBe(0);
    expect(dup.verdicts.every((v) => v.gaps.join(" ").includes("duplicate"))).toBe(true);
  });

  it("S086 post-approval edits and explanation changes invalidate approval", () => {
    const plan = buildGovernedEstimateActionPlan(planInput);
    const base = {
      env: EST_ON,
      permissionAllowed: true,
      approval: { approvedBy: "Billy", approvedAt: NOW.toISOString(), planHash: plan.planHash },
      estimateStatus: "draft",
      currentEstimateVersion: 3,
    };
    const tamperedTotal = { ...plan, totalCents: 999999 };
    expect(decideGovernedEstimateApply(tamperedTotal, base).denial).toBe("plan_content_mismatch");
    const tamperedLine = {
      ...plan,
      lines: plan.lines.map((l) => ({ ...l, unitPriceCents: 999999 })),
    };
    expect(decideGovernedEstimateApply(tamperedLine, base).denial).toBe("plan_content_mismatch");
    const reExplained = buildGovernedEstimateActionPlan({
      ...planInput,
      lines: [{ ...planInput.lines[0], explanation: "Different explanation." }],
    });
    expect(reExplained.planHash).not.toBe(plan.planHash);
    expect(decideGovernedEstimateApply(reExplained, base).denial).toBe("approval_plan_mismatch");
  });

  it("S086 overflow totals are never applyable", () => {
    const plan = buildGovernedEstimateActionPlan({
      ...planInput,
      lines: [{ ...planInput.lines[0], quantity: 1e308, unitPriceCents: 100 }],
    });
    expect(plan.applyableAfterApproval).toBe(false);
    expect(plan.totalCents).toBeNull();
  });
});
