import { ATHENA_CONTEXT_BUDGET } from "../modules/athena-context-engine/budget";
import { assertValidTelemetryRecord, buildTelemetryRecord } from "../modules/athena-kernel/telemetry";
import { buildMinimalAthenaContext } from "../modules/athena-kernel/context";
import { evaluateAthenaPolicy } from "../modules/athena-kernel/policy";
import { AthenaTelemetryRecord } from "../modules/athena-kernel/types";

// Backs `npm run athena:contracts` (docs/athena/roadmap/A1-ai-kernel-implementation-plan.md
// "Named Validation Gates"). HIGH-P4 in the A1 parallel readiness review
// requires this gate to include a runtime shape check for every emitted
// AthenaTelemetryRecord, not just presence of a telemetry call - that is
// exactly what assertValidTelemetryRecord below exercises.
describe("athena:contracts", () => {
  const baseInput = {
    orgId: "org-1",
    requestId: "req-1",
    traceId: "trace-1",
    executionId: "exec-1",
    spanType: "kernel" as const,
    status: "ok" as const,
    durationMs: 12,
  };

  it("builds a C011-shaped record that passes shape validation", () => {
    const record = buildTelemetryRecord(baseInput);
    expect(() => assertValidTelemetryRecord(record)).not.toThrow();
    expect(record.version).toBe("1.0.0");
    expect(record.redaction).toBe("metadata_only");
  });

  it("rejects records missing required C011 fields", () => {
    const missingOrg = { ...buildTelemetryRecord(baseInput), orgId: "" };
    expect(() => assertValidTelemetryRecord(missingOrg)).toThrow(/orgId/);

    const badVersion = { ...buildTelemetryRecord(baseInput), version: "2.0.0" } as unknown as AthenaTelemetryRecord;
    expect(() => assertValidTelemetryRecord(badVersion)).toThrow(/version/);

    const badSpan = { ...buildTelemetryRecord(baseInput), spanType: "not-a-span" } as unknown as AthenaTelemetryRecord;
    expect(() => assertValidTelemetryRecord(badSpan)).toThrow(/spanType/);

    const badStatus = { ...buildTelemetryRecord(baseInput), status: "not-a-status" } as unknown as AthenaTelemetryRecord;
    expect(() => assertValidTelemetryRecord(badStatus)).toThrow(/status/);

    const badRedaction = { ...buildTelemetryRecord(baseInput), redaction: "raw" } as unknown as AthenaTelemetryRecord;
    expect(() => assertValidTelemetryRecord(badRedaction)).toThrow(/redaction/);

    const negativeDuration = { ...buildTelemetryRecord(baseInput), durationMs: -1 };
    expect(() => assertValidTelemetryRecord(negativeDuration)).toThrow(/durationMs/);
  });

  it("strips raw-prompt-shaped metadata keys before a record can be built", () => {
    const record = buildTelemetryRecord({ ...baseInput, metadata: { message: "sensitive user text", safeField: "ok" } });
    expect(record.metadata).not.toHaveProperty("message");
    expect(record.metadata.safeField).toBe("ok");
  });

  it("rejects a record whose metadata still carries a chain-of-thought/prompt marker", () => {
    const contaminated = buildTelemetryRecord(baseInput);
    (contaminated.metadata as Record<string, unknown>).note = "raw prompt leaked here";
    expect(() => assertValidTelemetryRecord(contaminated)).toThrow(/redacted content/);
  });

  it("C001 minimal AI context always includes request/organization/user/permissions/selectedScope/budget/telemetry", () => {
    const context = buildMinimalAthenaContext({
      requestId: "req-1",
      traceId: "trace-1",
      executionId: "exec-1",
      actor: { userId: "user-1", orgId: "org-1", role: "technician", permissions: ["crm.read"] },
      request: { message: "hello", requestSource: "http" },
    });

    expect(context.version).toBe("1.0.0");
    expect(context.request.executionId).toBe("exec-1");
    expect(context.organization.orgId).toBe("org-1");
    expect(context.user.userId).toBe("user-1");
    expect(context.permissions.role).toBe("technician");
    expect(context.selectedScope).toEqual({});
    expect(context.budget).toEqual(ATHENA_CONTEXT_BUDGET);
    expect(context.telemetry.traceId).toBe("trace-1");
    // No A3+ business provider sections appear until live context assembly runs.
    expect(context).not.toHaveProperty("customers");
    expect(context).not.toHaveProperty("costbook");
    expect(context).not.toHaveProperty("knowledgeEngine");
  });

  it("C007 permission decision is deterministic, role-normalized, and org/user-scoped", () => {
    const decision = evaluateAthenaPolicy({ rawRole: "viewer", orgId: "org-1", userId: "user-1", capability: "draft_response" });
    expect(decision.version).toBe("1.0.0");
    expect(decision.role).toBe("technician"); // normalizeRole maps legacy "viewer" -> "technician"
    expect(decision.decision).toBe("allow");
    expect(decision.orgId).toBe("org-1");
    expect(decision.userId).toBe("user-1");

    const denied = evaluateAthenaPolicy({ rawRole: "owner", orgId: "org-1", userId: "user-1", capability: "mutate_business_record" });
    expect(denied.decision).toBe("deny");
  });
});

// AIE-020 — Structured response contracts (C013, docs/athena/contracts/README.md).
// The claim/evidence shapes have existed as types since AIE-003 Slice 1
// (app/modules/athena-kernel/types.ts) and ride on every kernel result as
// `claims: AthenaClaim[]`, but no runtime validator ever checked them —
// unlike every other Athena contract (C003/C004/C007/C010/C011 all have one).
// These tests exercise the exact assertValidAthenaClaim /
// assertValidEvidenceSource functions the kernel validates the attached
// claim set against before it reaches the client, not test-only duplicates.
import { assertValidAthenaClaim, assertValidEvidenceSource } from "../modules/athena-kernel/resultValidation";
import type { AthenaClaim, EvidenceSource } from "../modules/athena-kernel/types";

function validEvidenceSource(overrides: Partial<EvidenceSource> = {}): EvidenceSource {
  return {
    kind: "org-record",
    providerId: "tradeos.athena.context.costbook",
    providerVersion: "1.0.0",
    sourceId: "material-1",
    fetchedAt: "2026-12-02T07:00:00.000Z",
    provenanceStatus: "documented",
    orgId: "org-1",
    ...overrides,
  };
}

function validClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-1",
    kind: "amount",
    subjectId: "subject-1",
    field: "unitCost",
    value: "Copper pipe — $2.10 per LF",
    evidence: [validEvidenceSource()],
    state: "verified",
    derivedAt: "2026-12-02T07:00:00.000Z",
    ...overrides,
  };
}

describe("athena:contracts - evidence claim (C013)", () => {
  it("accepts a conforming claim with an org-record evidence source", () => {
    expect(() => assertValidAthenaClaim(validClaim())).not.toThrow();
  });

  it("accepts a conforming claim with optional fields (reason, inputClaimIds, supersededBy)", () => {
    const claim = validClaim({
      state: "conflicting",
      reason: "evidence disagrees on this price",
      inputClaimIds: ["claim-a", "claim-b"],
      supersededBy: "claim-winner",
    });
    expect(() => assertValidAthenaClaim(claim)).not.toThrow();
  });

  it("accepts a conforming evidence source with all optional fields", () => {
    const source = validEvidenceSource({
      kind: "knowledge-reference",
      sourceVersion: "ke-2026-12-01",
      sourceHash: "abc123",
      ttlMs: 300_000,
      expiresAt: "2026-12-02T07:05:00.000Z",
      orgId: null,
    });
    expect(() => assertValidEvidenceSource(source)).not.toThrow();
  });

  it("rejects a claim with an undocumented top-level key", () => {
    expect(() => assertValidAthenaClaim({ ...validClaim(), modelText: "free text" })).toThrow(/undocumented/);
  });

  it("rejects an evidence source with an undocumented key", () => {
    expect(() => assertValidEvidenceSource({ ...validEvidenceSource(), rawPrompt: "leaked" })).toThrow(/undocumented/);
  });

  it("rejects a claim missing required fields", () => {
    const { id, ...noId } = validClaim();
    expect(() => assertValidAthenaClaim(noId)).toThrow(/id/);
    const { evidence, ...noEvidence } = validClaim();
    expect(() => assertValidAthenaClaim(noEvidence)).toThrow(/evidence/);
    const { derivedAt, ...noDerivedAt } = validClaim();
    expect(() => assertValidAthenaClaim(noDerivedAt)).toThrow(/derivedAt/);
  });

  it("rejects a claim with an unknown kind or state", () => {
    expect(() => assertValidAthenaClaim(validClaim({ kind: "guess" as AthenaClaim["kind"] }))).toThrow(/kind/);
    expect(() => assertValidAthenaClaim(validClaim({ state: "certain" as AthenaClaim["state"] }))).toThrow(/state/);
  });

  it("rejects a claim with no evidence — absence of evidence is never a claim", () => {
    expect(() => assertValidAthenaClaim(validClaim({ evidence: [] }))).toThrow(/evidence/);
  });

  it("rejects a claim whose evidence source fails validation", () => {
    const badSource = validEvidenceSource({ kind: "model-said-so" as EvidenceSource["kind"] });
    expect(() => assertValidAthenaClaim(validClaim({ evidence: [badSource] }))).toThrow(/kind/);
  });

  it("rejects an evidence source with an unknown provenance status", () => {
    expect(() => assertValidEvidenceSource(validEvidenceSource({ provenanceStatus: "verified-current" as EvidenceSource["provenanceStatus"] }))).toThrow(/provenanceStatus/);
  });

  it("rejects an evidence source whose orgId is neither a string nor null", () => {
    expect(() => assertValidEvidenceSource(validEvidenceSource({ orgId: 42 as unknown as string }))).toThrow(/orgId/);
  });

  it("rejects non-ISO fetchedAt / derivedAt — the contract's dates are ISO strings", () => {
    expect(() => assertValidEvidenceSource(validEvidenceSource({ fetchedAt: "not-a-date" }))).toThrow(/fetchedAt/);
    expect(() => assertValidAthenaClaim(validClaim({ derivedAt: "Dec 2" }))).toThrow(/derivedAt/);
  });

  it("rejects a negative ttlMs and a non-string optional date", () => {
    expect(() => assertValidEvidenceSource(validEvidenceSource({ ttlMs: -1 }))).toThrow(/ttlMs/);
    expect(() => assertValidEvidenceSource(validEvidenceSource({ expiresAt: "soon" }))).toThrow(/expiresAt/);
  });

  it("rejects malformed optional claim fields", () => {
    expect(() => assertValidAthenaClaim(validClaim({ reason: 42 as unknown as string }))).toThrow(/reason/);
    expect(() => assertValidAthenaClaim(validClaim({ inputClaimIds: ["ok", 7] as unknown as string[] }))).toThrow(/inputClaimIds/);
    expect(() => assertValidAthenaClaim(validClaim({ supersededBy: "" }))).toThrow(/supersededBy/);
  });
});
