// AIE-003 Slice 3 — Truth Protocol gates (AIE-004).
//
// Failing-test-first per docs/athena/roadmap/aie-003-evidence-contracts-design.md
// §9 Slice 3, plus the post-merge implementation risks for Slices 3–4
// (assertion coverage, freshness at delivery, API/audit scope).
//
// Gate 1: a priced row with no attached claim is refused, never silently
// rendered. Gate 2: `verifyDraftClaims` — exact-match-first, deterministic,
// no LLM. Gate 3: every verification outcome is written to the audit ledger
// (the generation record's provenance) with claim ids + states, the verdict,
// and the evidence source ids behind each asserted value — no raw draft text,
// no raw prompt.
//
// Founder decisions D1/D2 (Billy, 2026-12-02) are the policy this gate
// enforces. D1: 90 days for supplier-influenced materials, 12 months for
// labor rates; no `asOfDate` caps at `unverified`. D2(a): `unverified`
// claims are shown labelled "unverified — reference data, confirm before
// quoting"; `unverified` amounts must never appear in an estimate draft
// that could be sent to a customer without review — Slice 3 is where that
// constraint is enforced, in the `customer-estimate` destination.
// --- Kernel wiring (Gates 2–3 in the draft path) -------------------------
// The draft path persists through the same in-memory Prisma fake the kernel
// service tests use (`db/client` mocked; no live database). The fake is
// declared before the service import, mirroring
// `app/tests/athena-kernel.service.test.ts`.
interface FakeExecutionRow {
  id: string;
  orgId: string;
  actorUserId: string;
  canonicalRole: string;
  state: string;
  safeSummary?: string | null;
  safeErrorCode?: string | null;
  roundTrips?: number;
}

interface FakeGenerationRow {
  id: string;
  orgId: string;
  actorUserId: string;
  executionId?: string;
  requestId: string;
  traceId: string;
  provider: string;
  model: string;
  providerVersion?: string;
  status: string;
  failureCode?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedUsd?: { toNumber(): number } | null;
  latencyMs: number;
  toolNamesJson: unknown;
  provenanceJson: unknown;
  retentionExpiresAt: Date;
  createdAt: Date;
  completedAt?: Date | null;
}

type FakeGenerationCreateData = Omit<FakeGenerationRow, "createdAt">;

const executions = new Map<string, FakeExecutionRow>();
const transitions: Array<{ executionId: string; fromState: string; toState: string; reasonCode: string }> = [];
const telemetryRows: Array<{ orgId: string; executionId: string; spanType: string; status: string; redaction: string; metadataJson: unknown; costJson: unknown }> = [];
const generationRows: FakeGenerationRow[] = [];

const athenaExecutionCreate = jest.fn(async ({ data }: { data: FakeExecutionRow }) => {
  executions.set(data.id, { ...data });
});
const athenaExecutionUpdate = jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeExecutionRow> }) => {
  const existing = executions.get(where.id);
  if (existing) executions.set(where.id, { ...existing, ...data });
});
const athenaExecutionFindFirst = jest.fn(async ({ where }: { where: { id: string } }) => executions.get(where.id) ?? null);
const athenaExecutionTransitionCreate = jest.fn(async ({ data }: { data: { executionId: string; fromState: string; toState: string; reasonCode: string } }) => {
  transitions.push(data);
});
const athenaTelemetryRecordCreate = jest.fn(async ({ data }: { data: (typeof telemetryRows)[number] }) => {
  telemetryRows.push(data);
});
const athenaTelemetryRecordCreateMany = jest.fn(async ({ data }: { data: Array<(typeof telemetryRows)[number]> }) => {
  telemetryRows.push(...data);
  return { count: data.length };
});
const athenaGenerationRunCreate = jest.fn(async ({ data }: { data: FakeGenerationCreateData }) => {
  const row: FakeGenerationRow = { ...data, createdAt: new Date() };
  generationRows.push(row);
  return row;
});

const fakeTx = {
  athenaExecution: { create: athenaExecutionCreate, update: athenaExecutionUpdate, findFirst: athenaExecutionFindFirst },
  athenaExecutionTransition: { create: athenaExecutionTransitionCreate },
  athenaTelemetryRecordRow: { create: athenaTelemetryRecordCreate, createMany: athenaTelemetryRecordCreateMany },
  athenaGenerationRun: { create: athenaGenerationRunCreate },
  $queryRaw: jest.fn(async () => []),
};

jest.mock("../db/client", () => ({
  prisma: {
    athenaExecution: { create: athenaExecutionCreate, update: athenaExecutionUpdate, findFirst: athenaExecutionFindFirst },
    athenaExecutionTransition: { create: athenaExecutionTransitionCreate },
    athenaTelemetryRecordRow: { create: athenaTelemetryRecordCreate, createMany: athenaTelemetryRecordCreateMany },
    athenaGenerationRun: { create: athenaGenerationRunCreate },
    $queryRaw: jest.fn(async () => []),
  },
  basePrisma: {
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(fakeTx)),
  },
}));

import { summarizeDraftEvidence, verifyDraftClaims, TRUTH_PROTOCOL_DECISION_TABLE } from "../modules/athena-kernel/truthprotocol";
import { attachClaimsToContextUsed, buildClaims } from "../modules/athena-kernel/claims";
import * as athenaClaims from "../modules/athena-kernel/claims";
import type { AthenaClaim, EvidenceSource } from "../modules/athena-kernel/types";
import { AthenaKernelService } from "../modules/athena-kernel/service";
import type { AthenaActorContext } from "../modules/athena-kernel/types";
import { createAthenaContextRegistry } from "../modules/athena-context-engine/registry";
import { createTestContextProvider } from "../modules/athena-context-engine/fixtures/testContextProvider";
import { getRolePermissions } from "../domain";

const ORG_ID = "org-1";
const NOW = new Date("2026-12-02T07:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const TTL_MS = 300_000;

function evidence(overrides: Partial<EvidenceSource> = {}): EvidenceSource {
  return {
    kind: "org-record",
    providerId: "tradeos.athena.context.costbook",
    providerVersion: "1.0.0",
    sourceId: "material-copper-pipe",
    fetchedAt: NOW_ISO,
    ttlMs: TTL_MS,
    expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(),
    asOfDate: "2026-11-20T00:00:00.000Z",
    provenanceStatus: "documented",
    orgId: ORG_ID,
    ...overrides,
  };
}

function amountClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-copper-825",
    kind: "amount",
    subjectId: "subject-copper-pipe",
    field: "unitCost",
    value: "Copper Pipe — $8.25 per ft",
    evidence: [evidence()],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

function referenceClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return amountClaim({
    id: "claim-steel-stud-198",
    subjectId: "subject-steel-stud",
    value: "3-5/8 Inch 20 Gauge Steel Stud Install — $1.98 per LF",
    evidence: [
      evidence({
        kind: "knowledge-reference",
        providerId: "tradeos.athena.context.knowledge-engine",
        sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
        provenanceStatus: "unverified-legacy",
        orgId: null,
        asOfDate: undefined,
      }),
    ],
    state: "unverified",
    reason: "reference data, confirm before quoting",
    ...overrides,
  });
}

function measurementClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-measurement-12ft",
    kind: "measurement",
    subjectId: "subject-measurement-12ft",
    field: "measurement",
    value: "12 ft",
    evidence: [
      evidence({
        kind: "user-supplied",
        providerId: "tradeos.athena.kernel.request",
        sourceId: "request:req-user-fact-1",
        provenanceStatus: "unverified-legacy",
        asOfDate: undefined,
      }),
    ],
    state: "unverified",
    reason: "stated by the contractor, not independently verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

function statusClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-job-status",
    kind: "status",
    subjectId: "subject-job-1",
    field: "status",
    value: "completed",
    evidence: [
      evidence({
        kind: "org-record",
        providerId: "tradeos.athena.context.dispatch",
        sourceId: "job-1",
        provenanceStatus: "documented",
      }),
    ],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

/**
 * AIE-005 follow-up — a subject-bound date claim, as `buildClaims`
 * produces it from a dispatch job's `scheduledStart`: the canonical
 * value form is "<subject> — <ISO date>", so the gate can bind a draft
 * date token to subject + field + value the same way amounts bind
 * subject + cents.
 */
function dateClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-job-1042-start",
    kind: "date",
    subjectId: "subject-job-1042",
    field: "scheduledStart",
    value: "Job 1042 Roof repair — 2026-12-15",
    evidence: [
      evidence({
        kind: "org-record",
        providerId: "tradeos.athena.context.dispatch",
        sourceId: "job-1042",
        provenanceStatus: "documented",
      }),
    ],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

/**
 * AIE-005 follow-up — a named-fact claim. No admitted section builds
 * `fact` claims yet (the AIE-006 reviewed registry is the design-named
 * first source); the verifier is source-agnostic, the same precedent as
 * Slice 3 status claims. The canonical value form is
 * "<subject> — <fact phrase>", and the phrase is the matchable value —
 * in the natural form the draft repeats ("a permit is required for
 * roofing", not the telegraphic "permit required for roofing"): Gate 2
 * is exact-match-first, so the phrase must be the wording the model
 * repeats verbatim.
 */
function factClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-permit-vigo",
    kind: "fact",
    subjectId: "subject-vigo-county",
    field: "permitRequired",
    value: "Vigo County, IN — a permit is required for roofing",
    evidence: [
      evidence({
        kind: "reviewed-registry",
        providerId: "tradeos.athena.context.code-references",
        sourceId: "code-ref-vigo-roofing",
        provenanceStatus: "documented",
      }),
    ],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

/** A date the contractor stated in their own message — bare ISO value, no subject. */
function userDateClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-user-date-1215",
    kind: "date",
    subjectId: "subject-user-date-1215",
    field: "date",
    value: "2026-12-15",
    evidence: [
      evidence({
        kind: "user-supplied",
        providerId: "tradeos.athena.kernel.request",
        sourceId: "request:req-user-fact-1",
        provenanceStatus: "unverified-legacy",
        asOfDate: undefined,
      }),
    ],
    state: "unverified",
    reason: "stated by the contractor, not independently verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

function verify(
  draftText: string,
  claims: AthenaClaim[],
  options: Parameters<typeof verifyDraftClaims>[2] = {}
): ReturnType<typeof verifyDraftClaims> {
  return verifyDraftClaims(draftText, claims, { now: NOW, ...options });
}

describe("AIE-003 Slice 3 — verifyDraftClaims (Gate 2, exact-match-first)", () => {
  it("refuses a draft asserting a price with no matching claim (Gate 1: no claim, no render)", () => {
    const result = verify("Copper Pipe is $9.99 per ft, which seems high for this job.", [amountClaim()]);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    expect(result.text).toContain("Copper Pipe");
    expect(result.text).toContain("$9.99");
    expect(result.text).not.toContain("which seems high for this job");
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_refusal")).toBe(true);
    // Gate 3: the ledger records the verdict + the checked claim ids, but
    // never raw draft text.
    expect(result.ledger.verdict).toBe("refused");
    expect(result.ledger.admittedClaimIds).toEqual(["claim-copper-825"]);
    expect(JSON.stringify(result.ledger)).not.toContain("which seems high for this job");
    expect(JSON.stringify(result.ledger)).not.toContain("Copper Pipe is $9.99 per ft");
  });

  it("refuses a draft with a priced row when the claim set is empty", () => {
    const result = verify("Copper Pipe is $9.99 per ft.", []);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    expect(result.ledger.admittedClaimIds).toEqual([]);
  });

  it("passes a draft asserting only verified values, untouched", () => {
    const draft = "Copper Pipe is $8.25 per ft.";
    const result = verify(draft, [amountClaim()]);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.warnings).toEqual([]);
    expect(result.ledger.verdict).toBe("passed");
    expect(result.ledger.asserted).toHaveLength(1);
    expect(result.ledger.asserted[0]).toMatchObject({
      claimId: "claim-copper-825",
      state: "verified",
      effectiveState: "verified",
      field: "unitCost",
      value: "Copper Pipe — $8.25 per ft",
      evidenceSourceIds: ["material-copper-pipe"],
    });
  });

  it("downgrades a draft asserting an unverified value as certain, appending the qualifier", () => {
    const result = verify(
      "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.",
      [referenceClaim()]
    );

    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.");
    expect(result.text).toContain("unverified — reference data, confirm before quoting");
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "truth_protocol_unverified_claim" })
    );
    expect(result.ledger.downgraded).toHaveLength(1);
    expect(result.ledger.downgraded[0].claimId).toBe("claim-steel-stud-198");
  });

  it("passes an unverified value that is already labelled, untouched", () => {
    const draft =
      "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF [claim: unverified — reference data, confirm before quoting].";
    const result = verify(draft, [referenceClaim()]);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.warnings).toEqual([]);
  });

  it("refuses a draft asserting a conflicting value, presenting both values with no winner selected", () => {
    const orgClaim = amountClaim();
    const referenceConflict = amountClaim({
      id: "claim-copper-950",
      value: "Copper Pipe — $9.50 per ft",
      evidence: [
        evidence({
          kind: "knowledge-reference",
          providerId: "tradeos.athena.context.knowledge-engine",
          sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
          provenanceStatus: "unverified-legacy",
          orgId: null,
          asOfDate: undefined,
        }),
      ],
      state: "conflicting",
      reason: "evidence disagrees on this price",
    });
    // Both claims are conflicting (the Slice 1 conflict pass marks the
    // whole group); the draft picks one of them.
    const orgConflict = { ...orgClaim, state: "conflicting" as const, reason: "evidence disagrees on this price" };
    const result = verify("Copper Pipe is $8.25 per ft.", [orgConflict, referenceConflict]);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_conflict_refusal");
    // Both values are presented, with their sources, and neither is
    // selected as the answer.
    expect(result.text).toContain("$8.25");
    expect(result.text).toContain("$9.50");
    expect(result.text).not.toContain("use $8.25");
    expect(result.text).not.toContain("use $9.50");
  });

  it("refuses PVC at $2.10 when only a copper price of $2.10 was admitted (subject + field binding)", () => {
    const copperAt210 = amountClaim({
      value: "Copper Pipe — $2.10 per ft",
      evidence: [evidence({ sourceId: "material-copper-pipe" })],
    });
    const result = verify("PVC Pipe costs $2.10 per ft.", [copperAt210]);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    // A bare value admitted for one subject never validates an assertion
    // about another.
    expect(result.text).toContain("$2.10");
  });

  it("binds each money token to the nearest subject on its line", () => {
    const copper = amountClaim();
    const pvc = amountClaim({
      id: "claim-pvc-210",
      subjectId: "subject-pvc-pipe",
      value: "PVC Pipe — $2.10 per ft",
      evidence: [evidence({ sourceId: "material-pvc-pipe" })],
    });

    expect(
      verify("Copper Pipe is $8.25 per ft and PVC Pipe is $2.10 per ft.", [copper, pvc]).verdict
    ).toBe("passed");
    expect(
      verify("Copper Pipe is $2.10 per ft and PVC Pipe is $8.25 per ft.", [copper, pvc]).verdict
    ).toBe("refused");
  });

  it("refuses a draft saying a job is complete when only in progress was admitted", () => {
    const statusClaim: AthenaClaim = {
      id: "claim-job-status",
      kind: "status",
      subjectId: "subject-job-1",
      field: "status",
      value: "in progress",
      evidence: [
        evidence({
          kind: "org-record",
          providerId: "tradeos.athena.context.dispatch",
          sourceId: "job-1",
          provenanceStatus: "documented",
        }),
      ],
      state: "verified",
      derivedAt: NOW_ISO,
    };

    expect(verify("The job is complete.", [statusClaim]).verdict).toBe("refused");
    expect(verify("The job is in progress.", [statusClaim]).verdict).toBe("passed");
  });

  it("passes a user-supplied measurement repeated plainly — the contractor's own words need no qualifier", () => {
    const measurementClaim: AthenaClaim = {
      id: "claim-room-12ft",
      kind: "measurement",
      subjectId: "subject-measurement-12ft",
      field: "measurement",
      value: "12 ft",
      evidence: [
        evidence({
          kind: "user-supplied",
          providerId: "tradeos.athena.kernel.request",
          sourceId: "request:req-user-fact-1",
          provenanceStatus: "unverified-legacy",
          asOfDate: undefined,
        }),
      ],
      state: "unverified",
      reason: "stated by the contractor, not independently verified",
      derivedAt: NOW_ISO,
    };

    const result = verify("The room is 12 ft wide.", [measurementClaim]);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe("The room is 12 ft wide.");
  });

  it("re-derives a verified claim whose evidence expired by response time as stale, and downgrades it", () => {
    const expiring = amountClaim({
      evidence: [evidence({ expiresAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString() })],
    });
    const later = new Date(NOW.getTime() + 10 * 60 * 1000);
    const result = verify("Copper Pipe is $8.25 per ft.", [expiring], { now: later });

    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("stale");
    expect(result.text).toContain("evidence expired");
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "truth_protocol_stale_claim" })
    );
    expect(result.ledger.admittedClaimStates).toContainEqual(
      expect.objectContaining({ claimId: "claim-copper-825", state: "verified", effectiveState: "stale" })
    );
  });

  it("re-derives a derived total as stale when its input went stale between assembly and response", () => {
    const input = amountClaim({
      id: "claim-input-copper",
      evidence: [evidence({ expiresAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString() })],
    });
    const derived: AthenaClaim = {
      id: "claim-estimate-total",
      kind: "amount",
      subjectId: "subject-estimate-total",
      field: "totalPrice",
      value: "Estimate total — $16.50",
      evidence: [],
      state: "verified",
      derivedAt: NOW_ISO,
      inputClaimIds: [input.id],
    };
    const later = new Date(NOW.getTime() + 10 * 60 * 1000);
    const result = verify("Estimate total: $16.50", [input, derived], { now: later });

    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("stale");
    expect(result.ledger.admittedClaimStates).toContainEqual(
      expect.objectContaining({ claimId: "claim-estimate-total", state: "verified", effectiveState: "stale" })
    );
    expect(result.ledger.admittedClaimStates).toContainEqual(
      expect.objectContaining({ claimId: "claim-input-copper", state: "verified", effectiveState: "stale" })
    );
  });

  it("keeps an unverified claim unverified when its evidence expires — provenance wins over expiry", () => {
    const expiringUnverified = referenceClaim({
      evidence: [
        evidence({
          kind: "knowledge-reference",
          providerId: "tradeos.athena.context.knowledge-engine",
          sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
          provenanceStatus: "unverified-legacy",
          orgId: null,
          asOfDate: undefined,
          expiresAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString(),
        }),
      ],
    });
    const later = new Date(NOW.getTime() + 10 * 60 * 1000);
    const result = verify(
      "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.",
      [expiringUnverified],
      { now: later }
    );

    expect(result.verdict).toBe("downgraded");
    expect(result.ledger.admittedClaimStates).toContainEqual(
      expect.objectContaining({
        claimId: "claim-steel-stud-198",
        state: "unverified",
        effectiveState: "unverified",
      })
    );
    expect(result.text).toContain("evidence expired");
  });

  describe("D2 — the customer-estimate destination (unverified amounts never go to a customer without review)", () => {
    it("blocks an unverified amount even when it is labelled", () => {
      const draft =
        "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF [claim: unverified — reference data, confirm before quoting].";
      const result = verify(draft, [referenceClaim()], { destination: "customer-estimate" });

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.text).toContain("$1.98");
      expect(result.text).toContain("customer");
    });

    it("blocks a stale amount in a customer-facing draft", () => {
      const stale = amountClaim({
        state: "stale",
        reason: "price older than 90 days",
      });
      const result = verify("Copper Pipe is $8.25 per ft.", [stale], {
        destination: "customer-estimate",
      });

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
    });

    it("passes verified amounts plus a total in a customer-facing draft — the total inherits its verified inputs", () => {
      const result = verify("Copper Pipe is $8.25 per ft.\nTotal: $8.25", [amountClaim()], {
        destination: "customer-estimate",
      });

      expect(result.verdict).toBe("passed");
      expect(result.text).toBe("Copper Pipe is $8.25 per ft.\nTotal: $8.25");
    });

    it("blocks a customer-facing total when its inputs are not all verified", () => {
      const result = verify(
        "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.\nTotal: $1.98",
        [referenceClaim()],
        { destination: "customer-estimate" }
      );

      expect(result.verdict).toBe("refused");
    });

    it("records the state-by-destination decision table", () => {
      expect(TRUTH_PROTOCOL_DECISION_TABLE).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            state: "verified",
            contractorChat: "pass",
            customerEstimate: "pass",
          }),
          expect.objectContaining({
            state: "unverified",
            contractorChat: "downgrade",
            customerEstimate: "refuse",
          }),
          expect.objectContaining({
            state: "stale",
            contractorChat: "downgrade",
            customerEstimate: "refuse",
          }),
          expect.objectContaining({
            state: "conflicting",
            contractorChat: "refuse",
            customerEstimate: "refuse",
          }),
        ])
      );
    });
  });

  describe("reviewedGate — the send-path reviewed exception (customer-estimate only)", () => {
    // Send-path design §5/§8: a reviewed unverified/stale catalog amount
    // (evidence org-record / knowledge-reference) passes, labelled, in a
    // customer-facing draft when the DES-10-F2 checklist is complete.
    // Drift cannot pass through it — the send-claims builder admits a
    // catalog claim only for a line amount that still equals its catalog
    // row's current price, so the drift check is covered in
    // sendClaims.test.ts, not here.
    function orgUnverifiedClaim(): AthenaClaim {
      return amountClaim({
        id: "claim-copper-unverified",
        evidence: [
          evidence({
            provenanceStatus: "unverified-legacy",
            asOfDate: undefined,
          }),
        ],
        state: "unverified",
        reason: "no recorded source/date",
      });
    }

    it("passes a reviewed unverified org-record amount in a customer-facing draft, labelled", () => {
      const result = verify("Copper Pipe is $8.25 per ft.", [orgUnverifiedClaim()], {
        destination: "customer-estimate",
        reviewedGate: { reviewComplete: true },
      });
      expect(result.verdict).toBe("passed");
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: "truth_protocol_reviewed_label" })
      );
    });

    it("refuses the same amount without the reviewed gate", () => {
      const result = verify("Copper Pipe is $8.25 per ft.", [orgUnverifiedClaim()], {
        destination: "customer-estimate",
      });
      expect(result.verdict).toBe("refused");
    });

    it("refuses the same amount when the checklist is incomplete", () => {
      const result = verify("Copper Pipe is $8.25 per ft.", [orgUnverifiedClaim()], {
        destination: "customer-estimate",
        reviewedGate: { reviewComplete: false },
      });
      expect(result.verdict).toBe("refused");
    });

    it("passes a reviewed stale catalog amount, labelled with the stale reason", () => {
      const stale = amountClaim({
        evidence: [evidence({ asOfDate: "2026-08-01T00:00:00.000Z" })],
        state: "stale",
        reason: "price older than 90 days",
      });
      const result = verify("Copper Pipe is $8.25 per ft.", [stale], {
        destination: "customer-estimate",
        reviewedGate: { reviewComplete: true },
      });
      expect(result.verdict).toBe("passed");
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: "truth_protocol_reviewed_label" })
      );
    });

    it("refuses a conflicting catalog amount even after review", () => {
      const conflict = {
        ...orgUnverifiedClaim(),
        state: "conflicting" as const,
        reason: "evidence disagrees on this price",
      };
      const result = verify("Copper Pipe is $8.25 per ft.", [conflict], {
        destination: "customer-estimate",
        reviewedGate: { reviewComplete: true },
      });
      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_conflict_refusal");
    });

    it("does not let an owner-stated amount pass through the reviewed gate alone", () => {
      const ownerStated = amountClaim({
        id: "claim-owner-stated",
        evidence: [
          evidence({
            kind: "owner-stated",
            providerId: "tradeos.athena.kernel.request",
            sourceId: "estimate:estimate-1:clause-1",
          }),
        ],
        state: "unverified",
        reason: "contractor-stated — confirm before quoting",
      });
      const result = verify("Copper Pipe is $8.25 per ft.", [ownerStated], {
        destination: "customer-estimate",
        reviewedGate: { reviewComplete: true },
      });
      expect(result.verdict).toBe("refused");
    });

    it("passes a total whose inputs are one verified and one reviewed amount, labelled", () => {
      const result = verify(
        "Copper Pipe is $8.25 per ft.\n3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.\nTotal: $10.23",
        [amountClaim(), referenceClaim()],
        { destination: "customer-estimate", reviewedGate: { reviewComplete: true } }
      );
      expect(result.verdict).toBe("passed");
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: "truth_protocol_reviewed_label" })
      );
    });

    it("does not change contractor chat: the reviewed gate still downgrades there", () => {
      const result = verify("3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.", [referenceClaim()], {
        destination: "contractor-chat",
        reviewedGate: { reviewComplete: true },
      });
      expect(result.verdict).toBe("downgraded");
    });
  });

  describe("supported assertion forms (post-merge risk: define them, don't imply more)", () => {
    it("refuses a draft inventing a date — dates are scanned in AIE-005 (follow-up to Slice 3)", () => {
      // AIE-005 follow-up: the Slice 3 gap test pinned dates as unscanned.
      // A draft asserting a date with no matching date claim is now
      // refused, the same way an invented price is — the ledger records
      // the normalized date token, never the draft sentence.
      const result = verify("The permit was issued on 2026-11-01.", [amountClaim()]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.refused).toContainEqual(
        expect.objectContaining({ value: "2026-11-01", reason: "no matching claim" })
      );
      expect(JSON.stringify(result.ledger)).not.toContain("The permit was issued on 2026-11-01.");
    });

    it("does not refuse a measurement when no measurement claim is admitted — the kind is unscanned then", () => {
      const result = verify("The patio is 200 SF.", [amountClaim()]);

      expect(result.verdict).toBe("passed");
    });
  });

  describe("AIE-005 follow-up — date and named-fact scanning (Gate 2)", () => {
    it("refuses a date asserted for a different subject at the same value — a bare value never validates another subject", () => {
      // The admitted date (2026-12-15) belongs to Job 1042; the same date
      // asserted about Job 1043 is invented.
      const result = verify("Job 1043 Gutter install starts 2026-12-15.", [dateClaim()]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.refused).toContainEqual(
        expect.objectContaining({ value: "2026-12-15", reason: "no matching claim" })
      );
    });

    it("refuses a different date asserted about the same subject", () => {
      const result = verify("Job 1042 Roof repair starts December 16, 2026.", [dateClaim()]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
    });

    it("passes a draft asserting an admitted date, untouched, in ISO, slash, and long forms", () => {
      expect(verify("Job 1042 Roof repair starts 2026-12-15.", [dateClaim()]).verdict).toBe("passed");
      const slash = verify("Job 1042 Roof repair starts 12/15/2026.", [dateClaim()]);
      expect(slash.verdict).toBe("passed");
      expect(slash.text).toBe("Job 1042 Roof repair starts 12/15/2026.");
      const long = verify("Job 1042 Roof repair starts December 15, 2026.", [dateClaim()]);
      expect(long.verdict).toBe("passed");
      // A rendered dispatch datetime repeats the same day — the time
      // suffix does not hide the date from the gate.
      expect(verify("Job 1042 Roof repair starts 2026-12-15T09:00:00.000Z.", [dateClaim()]).verdict).toBe("passed");
      expect(verify("Job 1042 Roof repair starts 2026-12-16T09:00:00.000Z.", [dateClaim()]).verdict).toBe("refused");
      expect(long.ledger.asserted).toContainEqual(
        expect.objectContaining({
          claimId: "claim-job-1042-start",
          field: "scheduledStart",
          value: "Job 1042 Roof repair — 2026-12-15",
        })
      );
    });

    it("binds the date field from the assertion's wording — starts matches scheduledStart, ends does not", () => {
      expect(verify("Job 1042 Roof repair starts December 15, 2026.", [dateClaim()]).verdict).toBe("passed");
      // The same date asserted as an end date does not validate against
      // a scheduledStart claim.
      expect(verify("Job 1042 Roof repair ends December 15, 2026.", [dateClaim()]).verdict).toBe("refused");
      // A date with no field signal asserts no field and matches either.
      expect(verify("Job 1042 Roof repair — December 15, 2026.", [dateClaim()]).verdict).toBe("passed");
      // And the end form validates against an end claim.
      const endClaim = dateClaim({
        id: "claim-job-1042-end",
        field: "scheduledEnd",
        value: "Job 1042 Roof repair — 2026-12-15",
      });
      expect(verify("Job 1042 Roof repair ends December 15, 2026.", [endClaim]).verdict).toBe("passed");
      expect(verify("Job 1042 Roof repair starts December 15, 2026.", [endClaim]).verdict).toBe("refused");
    });

    it("passes a user-supplied date repeated plainly — the contractor's own words need no qualifier or subject", () => {
      const result = verify("We start on 2026-12-15.", [userDateClaim()]);

      expect(result.verdict).toBe("passed");
      expect(result.text).toBe("We start on 2026-12-15.");
      // The slash form normalizes to the same ISO date.
      expect(verify("We start on 12/15/2026.", [userDateClaim()]).verdict).toBe("passed");
    });

    it("refuses a named fact asserted about a different jurisdiction", () => {
      // "Permit required for roofing" is admitted for Vigo County, IN —
      // the same requirement asserted about Clay County is invented.
      const result = verify("A permit is required for roofing in Clay County, IN.", [factClaim()]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.text).toContain("a permit is required for roofing");
    });

    it("passes a draft asserting an admitted named fact, untouched", () => {
      const draft = "In Vigo County, IN, a permit is required for roofing.";
      const result = verify(draft, [factClaim()]);

      expect(result.verdict).toBe("passed");
      expect(result.text).toBe(draft);
      expect(result.ledger.asserted).toContainEqual(
        expect.objectContaining({
          claimId: "claim-permit-vigo",
          field: "permitRequired",
          value: "Vigo County, IN — a permit is required for roofing",
        })
      );
    });

    it("refuses a named fact asserted with no subject — the phrase alone does not bind", () => {
      // Design §5.2: a draft assertion matches a claim only when the
      // claim's value appears together with its subject's rendered name.
      const result = verify("A permit is required for roofing.", [factClaim()]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
    });

    it("withholds a document assertion when no fact claim is admitted — AIE-011 §5 supersedes the Slice 3 precedent", () => {
      // AIE-011 §5: named facts are still unscanned with no fact claim
      // admitted (the phrases come from the claims), but a document
      // assertion is signal-scanned even then — rule language +
      // document-source mention ("required" + "permit") must bind to
      // an admitted document fact claim or the sentence is withheld,
      // downgraded in contractor-chat, never refused outright.
      const result = verify("A permit is required for roofing in Vigo County, IN.", [amountClaim()]);

      expect(result.verdict).toBe("downgraded");
      expect(result.refusalCode).toBeNull();
      expect(result.text).not.toContain("permit is required for roofing");
      expect(result.text).toContain("withheld as unverified — permit required (no admitted document source; see References)");
      expect(result.ledger.refused).toHaveLength(0);
      expect(result.ledger.withheldDocuments).toEqual([{ value: "permit required" }]);
    });

    it("downgrades an unverified date in contractor chat and refuses it in a customer-facing draft", () => {
      const unverifiedDate = dateClaim({
        state: "unverified",
        reason: "no recorded source/date",
      });
      const draft = "Job 1042 Roof repair starts December 15, 2026.";
      const chat = verify(draft, [unverifiedDate]);
      expect(chat.verdict).toBe("downgraded");
      expect(chat.text).toContain("unverified — no recorded source/date");
      expect(chat.warnings).toContainEqual(
        expect.objectContaining({ code: "truth_protocol_unverified_claim" })
      );
      const customer = verify(draft, [unverifiedDate], { destination: "customer-estimate" });
      expect(customer.verdict).toBe("refused");
      expect(customer.refusalCode).toBe("truth_protocol_refusal");
      expect(customer.text).toContain("2026-12-15");
    });

    it("downgrades an unverified named fact in contractor chat and refuses it in a customer-facing draft", () => {
      const unverifiedFact = factClaim({
        state: "unverified",
        reason: "reference data, confirm before quoting",
      });
      const draft = "In Vigo County, IN, a permit is required for roofing.";
      expect(verify(draft, [unverifiedFact]).verdict).toBe("downgraded");
      expect(verify(draft, [unverifiedFact], { destination: "customer-estimate" }).verdict).toBe("refused");
    });

    it("downgrades a stale date in contractor chat and refuses it in a customer-facing draft", () => {
      const staleDate = dateClaim({
        state: "stale",
        reason: "evidence expired 2026-12-01",
      });
      const draft = "Job 1042 Roof repair starts December 15, 2026.";
      const chat = verify(draft, [staleDate]);
      expect(chat.verdict).toBe("downgraded");
      expect(chat.text).toContain("stale");
      expect(chat.warnings).toContainEqual(
        expect.objectContaining({ code: "truth_protocol_stale_claim" })
      );
      expect(verify(draft, [staleDate], { destination: "customer-estimate" }).verdict).toBe("refused");
    });

    it("refuses a draft asserting a conflicting date, presenting both dates with no winner selected", () => {
      const first = { ...dateClaim(), state: "conflicting" as const, reason: "evidence disagrees on this date" };
      const second = dateClaim({
        id: "claim-job-1042-start-2",
        value: "Job 1042 Roof repair — 2026-12-16",
        state: "conflicting",
        reason: "evidence disagrees on this date",
      });
      const result = verify("Job 1042 Roof repair starts December 15, 2026.", [first, second]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_conflict_refusal");
      expect(result.text).toContain("2026-12-15");
      expect(result.text).toContain("2026-12-16");
    });

    it("does not refuse a draft with no date or fact assertions for an admitted date claim", () => {
      const result = verify("Here is your draft.", [dateClaim(), factClaim()]);

      expect(result.verdict).toBe("passed");
      expect(result.ledger.admittedClaimIds).toEqual(["claim-job-1042-start", "claim-permit-vigo"]);
    });
  });

  describe("Codex P2 review findings (PR #1256)", () => {
    it("refuses a draft repeating an admitted price with a different unit (unit is part of the match, §5.2)", () => {
      // Verified `Copper Pipe — $8.25 per ft` must not validate `$8.25 per yard`.
      expect(verify("Copper Pipe costs $8.25 per yard.", [amountClaim()]).verdict).toBe("refused");
      // Equivalent units still match through the shared normalization (foot → ft).
      expect(verify("Copper Pipe costs $8.25 per foot.", [amountClaim()]).verdict).toBe("passed");
    });

    it("does not treat dimensions inside an admitted material name as standalone measurements", () => {
      const pvcPipe = amountClaim({
        id: "claim-pvc-pipe-825",
        subjectId: "subject-2inch-pvc-pipe",
        value: "2 Inch PVC Pipe — $8.25 per ft",
        evidence: [evidence({ sourceId: "material-pvc-pipe" })],
      });
      // The request's `12 ft` measurement claim is admitted, so the kind is
      // scanned — but the `2 inch` inside the catalog name is grounded by
      // the amount claim, not an invented measurement assertion.
      const result = verify("2 Inch PVC Pipe — $8.25 per ft.", [pvcPipe, measurementClaim()]);

      expect(result.verdict).toBe("passed");
      expect(result.text).toBe("2 Inch PVC Pipe — $8.25 per ft.");
    });

    it("binds each price to the nearest preceding subject occurrence, not the first on the line", () => {
      const copper = amountClaim();
      const pvc = amountClaim({
        id: "claim-pvc-210",
        subjectId: "subject-pvc-pipe",
        value: "PVC Pipe — $2.10 per ft",
        evidence: [evidence({ sourceId: "material-pvc-pipe" })],
      });

      expect(
        verify(
          "Copper Pipe is $8.25 per ft. PVC Pipe is $2.10 per ft. Copper Pipe is $8.25 per ft.",
          [copper, pvc]
        ).verdict
      ).toBe("passed");
    });

    it("matches complete status tokens, not substrings", () => {
      const completed = statusClaim();
      // `completed` must not be rescanned as the shorter `complete`.
      expect(verify("The job is completed.", [completed]).verdict).toBe("passed");
      expect(verify("The job is complete.", [completed]).verdict).toBe("refused");
      const paid = statusClaim({
        id: "claim-invoice-paid",
        subjectId: "subject-invoice-1",
        value: "paid",
        evidence: [evidence({ sourceId: "invoice-1" })],
      });
      // `unpaid` must not validate as the supported `paid`.
      expect(verify("The invoice is unpaid.", [paid]).verdict).toBe("refused");
      expect(verify("The invoice is paid.", [paid]).verdict).toBe("passed");
    });
  });

  describe("CodeRabbit round-2 review findings (PR #1256)", () => {
    it("does not let one assertion's qualifier cover a second price on the same line", () => {
      const copper = amountClaim({
        state: "unverified",
        reason: "reference data, confirm before quoting",
      });
      const pvc = amountClaim({
        id: "claim-pvc-210",
        subjectId: "subject-pvc-pipe",
        value: "PVC Pipe — $2.10 per ft",
        evidence: [evidence({ sourceId: "material-pvc-pipe" })],
        state: "unverified",
        reason: "reference data, confirm before quoting",
      });
      // Only the copper price carries its qualifier; the PVC price on the
      // same line must still be downgraded.
      const draft =
        "Copper Pipe is $8.25 per ft [claim: unverified — reference data, confirm before quoting] and PVC Pipe is $2.10 per ft.";
      const result = verify(draft, [copper, pvc]);

      expect(result.verdict).toBe("downgraded");
      expect(result.ledger.downgraded).toHaveLength(1);
      expect(result.ledger.downgraded[0].claimId).toBe("claim-pvc-210");
    });

    it("does not reuse an admitted subject for a different subject's price in the next sentence", () => {
      const result = verify("Copper Pipe costs $8.25 per ft. PVC Pipe costs $8.25 per ft.", [
        amountClaim(),
      ]);

      // DES-4 leg-2 degrade: the admitted Copper sentence is
      // delivered; the invented PVC sentence is withheld and named,
      // not delivered and not a whole-draft refusal.
      expect(result.verdict).toBe("downgraded");
      expect(result.refusalCode).toBeNull();
      expect(result.text).toContain("Copper Pipe costs $8.25 per ft.");
      expect(result.text).not.toContain("PVC Pipe costs");
      expect(result.text).toContain("withheld as unverified");
      // The valid Copper Pipe assertion stays matched; only the PVC price
      // is refused.
      expect(result.ledger.asserted).toHaveLength(1);
      expect(result.ledger.refused).toHaveLength(1);
      expect(result.ledger.refused[0].value).toBe("$8.25");
      expect(result.ledger.withheldAssertions).toEqual([{ value: "$8.25" }]);
      // Customer-estimate keeps the whole-draft refusal (D2).
      const customer = verify(
        "Copper Pipe costs $8.25 per ft. PVC Pipe costs $8.25 per ft.",
        [amountClaim()],
        { destination: "customer-estimate" }
      );
      expect(customer.verdict).toBe("refused");
    });

    it("does not exempt an explicit per-unit price from the total exception", () => {
      // A per-unit price needs an amount claim even when the line says
      // "total".
      expect(verify("Total cost: PVC Pipe is $9.99 per ft.", []).verdict).toBe("refused");
      // A genuine subject-less total stays repeatable in contractor chat.
      expect(verify("Total cost: $9.99.", []).verdict).toBe("passed");
    });

    it("does not let a unit-cost claim validate a total assertion", () => {
      // Only a `unitCost` claim is admitted: "Copper Pipe total: $8.25"
      // asserts a total, not a unit price.
      expect(verify("Copper Pipe total: $8.25", [amountClaim()]).verdict).toBe("refused");
      // A total claim validates a total assertion, and an ordinary
      // per-unit assertion still validates against a unit-cost claim.
      const totalClaim = amountClaim({
        id: "claim-copper-total",
        field: "totalPrice",
        value: "Copper Pipe — $8.25",
      });
      expect(verify("Copper Pipe total: $8.25", [totalClaim]).verdict).toBe("passed");
      expect(verify("Copper Pipe is $8.25 per ft.", [amountClaim()]).verdict).toBe("passed");
    });

    it("normalizes SF and sq ft to the same amount unit", () => {
      const drywall = amountClaim({
        id: "claim-drywall-200",
        subjectId: "subject-drywall",
        value: "Drywall — $2.00 per SF",
        evidence: [evidence({ sourceId: "material-drywall" })],
      });
      expect(verify("Drywall costs $2.00 per sq ft.", [drywall]).verdict).toBe("passed");
    });

    it("records conflicting assertions in ledger.refused while keeping the asserted entry", () => {
      const orgConflict = {
        ...amountClaim(),
        state: "conflicting" as const,
        reason: "evidence disagrees on this price",
      };
      const referenceConflict = amountClaim({
        id: "claim-copper-950",
        value: "Copper Pipe — $9.50 per ft",
        evidence: [
          evidence({
            kind: "knowledge-reference",
            providerId: "tradeos.athena.context.knowledge-engine",
            sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
            provenanceStatus: "unverified-legacy",
            orgId: null,
            asOfDate: undefined,
          }),
        ],
        state: "conflicting",
        reason: "evidence disagrees on this price",
      });
      const result = verify("Copper Pipe is $8.25 per ft.", [orgConflict, referenceConflict]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_conflict_refusal");
      expect(result.ledger.asserted).toHaveLength(1);
      expect(result.ledger.refused).toContainEqual(
        expect.objectContaining({
          value: "Copper Pipe — $8.25 per ft",
          reason: expect.stringContaining("conflict"),
        })
      );
    });
  });
});

describe("AIE-005 Slice 4 — claim-level verification", () => {
  describe("freshness re-check at response time (controlled clock)", () => {
    it("re-derives a verified claim as stale when its evidence expires exactly at response time", () => {
      const expiring = amountClaim({
        evidence: [evidence({ expiresAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString() })],
      });
      // The boundary is inclusive: expiry at the response instant is expired.
      const atExpiry = new Date(NOW.getTime() + 5 * 60 * 1000);
      const result = verify("Copper Pipe is $8.25 per ft.", [expiring], { now: atExpiry });

      expect(result.verdict).toBe("downgraded");
      expect(result.text).toContain("stale");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-copper-825", state: "verified", effectiveState: "stale" })
      );
    });

    it("keeps a verified claim verified when its evidence is still fresh at response time", () => {
      const expiring = amountClaim({
        evidence: [evidence({ expiresAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString() })],
      });
      const beforeExpiry = new Date(NOW.getTime() + 4 * 60 * 1000);
      const result = verify("Copper Pipe is $8.25 per ft.", [expiring], { now: beforeExpiry });

      expect(result.verdict).toBe("passed");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-copper-825", state: "verified", effectiveState: "verified" })
      );
    });

    it("keeps a derived total unverified when its unverified input's evidence expires by response time", () => {
      const input = referenceClaim({
        evidence: [
          evidence({
            kind: "knowledge-reference",
            providerId: "tradeos.athena.context.knowledge-engine",
            sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
            provenanceStatus: "unverified-legacy",
            orgId: null,
            asOfDate: undefined,
            expiresAt: new Date(NOW.getTime() + 5 * 60 * 1000).toISOString(),
          }),
        ],
      });
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $1.98",
        evidence: [],
        state: "unverified",
        reason: "derived from unverified input",
        derivedAt: NOW_ISO,
        inputClaimIds: [input.id],
      };
      const later = new Date(NOW.getTime() + 10 * 60 * 1000);
      const result = verify("Estimate total: $1.98", [input, derived], { now: later });

      // Provenance wins over expiry for the derived claim too: it stays
      // unverified, with the expiry surfaced in its reason.
      expect(result.verdict).toBe("downgraded");
      expect(result.text).toContain("evidence expired");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-estimate-total", state: "unverified", effectiveState: "unverified" })
      );
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-steel-stud-198", state: "unverified", effectiveState: "unverified" })
      );
    });

    it("re-derives a derived total as conflicting when an input claim is conflicting", () => {
      const input = amountClaim({
        id: "claim-input-copper",
        state: "conflicting",
        reason: "evidence disagrees on this price",
      });
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $16.50",
        evidence: [],
        state: "conflicting",
        reason: "derived from conflicting input",
        derivedAt: NOW_ISO,
        inputClaimIds: [input.id],
      };
      const result = verify("Estimate total: $16.50", [input, derived]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_conflict_refusal");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-estimate-total", state: "conflicting", effectiveState: "conflicting" })
      );
    });

    it("re-derives a derived total as unknown when an input claim has no evidence admitted", () => {
      const input = amountClaim({
        id: "claim-input-copper",
        state: "unknown",
        reason: "no evidence admitted",
      });
      // The derived claim was `verified` at assembly (its builder did not
      // see the input go unknown); at response time it re-derives from
      // the input's re-checked state under the §4.3 weakness order.
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $16.50",
        evidence: [],
        state: "verified",
        derivedAt: NOW_ISO,
        inputClaimIds: [input.id],
      };
      const result = verify("Estimate total: $16.50", [input, derived]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-estimate-total", state: "verified", effectiveState: "unknown" })
      );
    });

    it("re-derives a derived total as unknown when an input claim id is missing from the admitted set", () => {
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $16.50",
        evidence: [],
        state: "verified",
        derivedAt: NOW_ISO,
        inputClaimIds: ["claim-does-not-exist"],
      };
      const result = verify("Estimate total: $16.50", [derived]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-estimate-total", state: "verified", effectiveState: "unknown" })
      );
    });

    it("keeps a stale claim stale at response time — it is downgraded, not re-verified or refused", () => {
      const stale = amountClaim({
        state: "stale",
        reason: "price older than 90 days",
      });
      const result = verify("Copper Pipe is $8.25 per ft.", [stale]);

      expect(result.verdict).toBe("downgraded");
      expect(result.text).toContain("stale — price older than 90 days");
      expect(result.warnings).toContainEqual(
        expect.objectContaining({ code: "truth_protocol_stale_claim" })
      );
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-copper-825", state: "stale", effectiveState: "stale" })
      );
    });
  });

  describe("per-claim source coverage (fail closed)", () => {
    it("refuses a draft asserting a verified claim that carries zero evidence sources", () => {
      const sourceless = amountClaim({ evidence: [] });
      const result = verify("Copper Pipe is $8.25 per ft.", [sourceless]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.text).not.toContain("Copper Pipe is $8.25 per ft.");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-copper-825", state: "verified", effectiveState: "unknown" })
      );
      expect(result.ledger.refused).toContainEqual(
        expect.objectContaining({
          value: "Copper Pipe — $8.25 per ft",
          reason: expect.stringContaining("no evidence source"),
        })
      );
    });

    it("refuses a derived total whose input claim carries zero evidence sources", () => {
      const input = amountClaim({ id: "claim-input-copper", evidence: [] });
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $16.50",
        evidence: [],
        state: "verified",
        derivedAt: NOW_ISO,
        inputClaimIds: [input.id],
      };
      const result = verify("Estimate total: $16.50", [input, derived]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-estimate-total", state: "verified", effectiveState: "unknown" })
      );
    });

    it("passes a derived total when every input claim carries at least one evidence source", () => {
      const input = amountClaim({ id: "claim-input-copper" });
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $16.50",
        evidence: [],
        state: "verified",
        derivedAt: NOW_ISO,
        inputClaimIds: [input.id],
      };
      const result = verify("Copper Pipe is $8.25 per ft.\nEstimate total: $16.50", [input, derived]);

      expect(result.verdict).toBe("passed");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-estimate-total", state: "verified", effectiveState: "verified" })
      );
    });

    it("refuses a measurement assertion whose claim carries zero evidence sources", () => {
      const sourceless = measurementClaim({ evidence: [] });
      const result = verify("The room is 12 ft wide.", [sourceless]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-measurement-12ft", state: "unverified", effectiveState: "unknown" })
      );
    });

    it("refuses a status assertion whose claim carries zero evidence sources", () => {
      const sourceless = statusClaim({ evidence: [] });
      const result = verify("The job is completed.", [sourceless]);

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-job-status", state: "verified", effectiveState: "unknown" })
      );
    });

    it("does not refuse a draft with no assertions for a sourceless admitted claim — the ledger still records it as unknown", () => {
      const sourceless = amountClaim({ evidence: [] });
      const result = verify("Here is your draft.", [sourceless]);

      expect(result.verdict).toBe("passed");
      expect(result.ledger.admittedClaimStates).toContainEqual(
        expect.objectContaining({ claimId: "claim-copper-825", state: "verified", effectiveState: "unknown" })
      );
    });
  });

  describe("contextUsed claim attachment (attachClaimsToContextUsed)", () => {
    it("attaches each claim to the contextUsed entry of its evidence provider, keeping counts", () => {
      const entries = attachClaimsToContextUsed(
        [
          { providerId: "tradeos.athena.context.costbook", label: "Costbook Context", itemCount: 1 },
          { providerId: "tradeos.athena.context.knowledge-engine", label: "Knowledge Engine Context", itemCount: 1 },
          { providerId: "tradeos.athena.context.weather", label: "Weather", itemCount: 2 },
        ],
        [amountClaim(), referenceClaim()]
      );

      expect(entries[0]).toEqual({
        providerId: "tradeos.athena.context.costbook",
        label: "Costbook Context",
        itemCount: 1,
        claims: [{ claimId: "claim-copper-825", state: "verified" }],
      });
      expect(entries[1].claims).toEqual([{ claimId: "claim-steel-stud-198", state: "unverified" }]);
      // A section whose rows yield no claims keeps its existing shape —
      // no empty `claims` field is added.
      expect(entries[2]).toEqual({ providerId: "tradeos.athena.context.weather", label: "Weather", itemCount: 2 });
      expect("claims" in entries[2]).toBe(false);
    });

    it("attaches a derived claim to its inputs' providers, and a user-supplied claim to no entry", () => {
      const derived: AthenaClaim = {
        id: "claim-estimate-total",
        kind: "amount",
        subjectId: "subject-estimate-total",
        field: "totalPrice",
        value: "Estimate total — $16.50",
        evidence: [],
        state: "verified",
        derivedAt: NOW_ISO,
        inputClaimIds: ["claim-copper-825"],
      };
      const entries = attachClaimsToContextUsed(
        [{ providerId: "tradeos.athena.context.costbook", label: "Costbook Context", itemCount: 1 }],
        [amountClaim(), derived, measurementClaim()]
      );

      expect(entries[0].claims).toEqual([
        { claimId: "claim-copper-825", state: "verified" },
        { claimId: "claim-estimate-total", state: "verified" },
      ]);
    });
  });
});

describe("kernel wiring — Gate 2 runs after generateDraft, Gate 3 lands on the generation record", () => {
  const baseEnv = { ATHENA_PROVIDER_MODE: "fake" } as NodeJS.ProcessEnv;

  // Same fixtures as the verifier tests above (module scope would shadow
  // the verifier block's locals, so they are re-declared here).
  const wiringOrgMaterial = {
    materialId: "mat-copper-pipe",
    name: "Copper Pipe",
    unitOfMeasure: "ft",
    unitCost: 8.25,
    provenanceStatus: "documented",
    lastPriceUpdate: "2026-11-20T00:00:00.000Z",
  };
  const wiringReferenceResult = {
    id: "b8feee9c-947e-44ba-821c-a4b796b6d49c",
    type: "costItem",
    name: "3-5/8 Inch 20 Gauge Steel Stud Install",
    unitOfMeasure: "LF",
    provenanceStatus: "unverified-legacy",
    metadata: {
      source: "knowledge-engine",
      totalUnitCost: 1.98,
      unit: "LF",
      provenanceStatus: "unverified-legacy",
    },
  };

  function actor(): AthenaActorContext {
    return {
      userId: "user-1",
      orgId: ORG_ID,
      role: "owner",
      permissions: [...getRolePermissions("owner")],
    };
  }

  beforeEach(() => {
    executions.clear();
    transitions.length = 0;
    telemetryRows.length = 0;
    generationRows.length = 0;
    jest.clearAllMocks();
  });

  it.each([
    { responseOffsetMs: 0, verified: 1, stale: 0 },
    { responseOffsetMs: 1, verified: 0, stale: 1 },
  ])("reports distinct asserted claims at delivery ($responseOffsetMs ms)", async ({ responseOffsetMs, verified, stale }) => {
    const expiresAt = new Date(NOW.getTime() + 1).toISOString();
    const claims = jest.spyOn(athenaClaims, "buildClaims").mockReturnValue([
      amountClaim({ evidence: [evidence({ expiresAt, ttlMs: 1 })] }),
      referenceClaim(),
    ]);
    jest.useFakeTimers({ doNotFake: ["setTimeout", "clearTimeout", "setImmediate", "clearImmediate", "nextTick", "queueMicrotask"] });
    jest.setSystemTime(NOW);
    try {
      const result = await new AthenaKernelService().handleRequest({
        request: { message: "What is the price of copper pipe?", requestSource: "http" },
        actor: actor(),
        requestId: "req-draft-evidence",
        env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv,
        contextRegistry: createAthenaContextRegistry(),
        provider: {
          generateDraft: async () => {
            jest.setSystemTime(NOW.getTime() + responseOffsetMs);
            return { text: "Copper Pipe is $8.25 per ft.\nCopper Pipe costs $8.25 per ft.", provider: "fake", model: "test" };
          },
        },
      });
      expect(result.success).toBe(true);
      expect(result.message).toContain("$8.25");
      expect(result.claims).toHaveLength(2);
      expect(result).toHaveProperty("draftEvidence", { verified, unverified: 0, stale });
    } finally {
      jest.useRealTimers();
      claims.mockRestore();
    }
  });

  it("refuses a provider draft asserting an invented price, and records the refusal in the generation ledger", async () => {
    const generateDraft = jest.fn(async () => ({ text: "Copper Pipe is $9.99 per ft.", provider: "fake", model: "test" }));
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the price of copper pipe?", requestSource: "http" },
      actor: actor(),
      requestId: "req-truth-1",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
    expect(result.message).toContain("couldn't verify");
    expect(result.message).not.toContain("Copper Pipe is $9.99 per ft.");
    expect(result.summary).toBe("Athena couldn't verify that draft against your records.");
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_refusal")).toBe(true);
    expect(generationRows).toHaveLength(1);
    const ledger = (generationRows[0].provenanceJson as Record<string, unknown>).truthProtocol as Record<string, unknown>;
    expect(ledger.verdict).toBe("refused");
    expect(result).not.toHaveProperty("draftEvidence");
    expect(ledger.admittedClaimIds).toEqual([]);
    expect(ledger.refused).toEqual([{ reason: "no matching claim", value: "$9.99" }]);
    // The ledger carries ids + states only — never the draft text itself.
    expect(JSON.stringify(ledger)).not.toContain("Copper Pipe is $9.99 per ft.");
  });

  it("passes a provider draft with no assertable values, and records a passed verdict", async () => {
    const generateDraft = jest.fn(async () => ({ text: "Here is your draft.", provider: "fake", model: "test" }));
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the price of copper pipe?", requestSource: "http" },
      actor: actor(),
      requestId: "req-truth-2",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
    });

    expect(result.success).toBe(true);
    expect(result.message).toBe("Here is your draft.");
    expect(result).not.toHaveProperty("draftEvidence");
    expect(generationRows).toHaveLength(1);
    const ledger = (generationRows[0].provenanceJson as Record<string, unknown>).truthProtocol as Record<string, unknown>;
    expect(ledger.verdict).toBe("passed");
    expect(ledger.checkedAt).toBeTruthy();
  });

  it("downgrades a draft asserting an unverified reference price, with the claim id in the ledger", async () => {
    const contextRegistry = createAthenaContextRegistry();
    contextRegistry.register(createTestContextProvider({
      id: "tradeos.athena.context.costbook",
      name: "Costbook Context",
      section: "costbook",
      itemCount: 1,
      data: { materials: [wiringOrgMaterial] },
    }));
    contextRegistry.register(createTestContextProvider({
      id: "tradeos.athena.context.knowledge-engine",
      name: "Knowledge Engine Context",
      section: "knowledgeEngine",
      itemCount: 1,
      data: { results: [wiringReferenceResult] },
    }));
    const generateDraft = jest.fn(async () => ({
      text: "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.",
      provider: "fake",
      model: "test",
    }));
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the price of the steel stud install?", requestSource: "http" },
      actor: actor(),
      requestId: "req-truth-3",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
      contextRegistry,
    });

    expect(result.success).toBe(true);
    expect(result.message).toContain("$1.98");
    expect(result.message).toContain("unverified — reference data, confirm before quoting");
    expect(result).toHaveProperty("draftEvidence", { verified: 0, unverified: 1, stale: 0 });
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_unverified_claim")).toBe(true);
    expect(generationRows).toHaveLength(1);
    const ledger = (generationRows[0].provenanceJson as Record<string, unknown>).truthProtocol as Record<string, unknown>;
    expect(ledger.verdict).toBe("downgraded");
    expect((ledger.asserted as Array<Record<string, unknown>>)).toHaveLength(1);
    expect((ledger.asserted as Array<Record<string, unknown>>)[0].evidenceSourceIds).toContain("knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c");
    expect((ledger.asserted as Array<Record<string, unknown>>)[0].state).toBe("unverified");
  });

  it("lists the claim ids and states behind each asserted number on contextUsed, with counts kept", async () => {
    const contextRegistry = createAthenaContextRegistry();
    contextRegistry.register(createTestContextProvider({
      id: "tradeos.athena.context.costbook",
      name: "Costbook Context",
      section: "costbook",
      itemCount: 1,
      data: { materials: [wiringOrgMaterial] },
    }));
    contextRegistry.register(createTestContextProvider({
      id: "tradeos.athena.context.knowledge-engine",
      name: "Knowledge Engine Context",
      section: "knowledgeEngine",
      itemCount: 1,
      data: { results: [wiringReferenceResult] },
    }));
    const generateDraft = jest.fn(async () => ({
      text: "3-5/8 Inch 20 Gauge Steel Stud Install is $1.98 per LF.",
      provider: "fake",
      model: "test",
    }));
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the price of the steel stud install?", requestSource: "http" },
      actor: actor(),
      requestId: "req-truth-4",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
      contextRegistry,
    });

    expect(result.success).toBe(true);
    const costbook = result.contextUsed.find((entry) => entry.providerId === "tradeos.athena.context.costbook");
    const knowledge = result.contextUsed.find((entry) => entry.providerId === "tradeos.athena.context.knowledge-engine");
    // Provider-section counts stay for compatibility.
    expect(costbook?.itemCount).toBe(1);
    expect(knowledge?.itemCount).toBe(1);
    const copper = (result.claims ?? []).find((claim) => claim.value === "Copper Pipe — $8.25 per ft");
    const stud = (result.claims ?? []).find(
      (claim) => claim.value === "3-5/8 Inch 20 Gauge Steel Stud Install — $1.98 per LF"
    );
    expect(copper).toBeDefined();
    expect(stud).toBeDefined();
    // Each entry carries the claims built from its section — claim id +
    // assembly state. The copper state is compared against the claim set
    // itself (not hardcoded) because its D1 staleness depends on the
    // wall-clock date the suite runs on; the reference claim is
    // unverified by construction, so its state is stable.
    expect(costbook?.claims).toEqual([{ claimId: copper!.id, state: copper!.state }]);
    expect(knowledge?.claims).toEqual([{ claimId: stud!.id, state: "unverified" }]);
    // Claim ids are hashes and states are enums — no raw draft text,
    // record ids, or internal source ids leak into `contextUsed`.
    const contextUsedJson = JSON.stringify(result.contextUsed);
    expect(contextUsedJson).not.toContain("material-copper-pipe");
    expect(contextUsedJson).not.toContain("knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c");
    expect(contextUsedJson).not.toContain("Steel Stud Install is $1.98 per LF.");
  });

  it("returns contextUsed without claim summaries when no context was assembled", async () => {
    const generateDraft = jest.fn(async () => ({ text: "Here is your draft.", provider: "fake", model: "test" }));
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the price of copper pipe?", requestSource: "http" },
      actor: actor(),
      requestId: "req-truth-5",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
    });

    expect(result.success).toBe(true);
    expect(result.message).toBe("Here is your draft.");
    // No assembly ran, so there is nothing to attach claims to — the
    // response keeps the existing empty shapes.
    expect(result.contextUsed).toEqual([]);
    expect(result.claims).toEqual([]);
  });
});

// DES-4 leg-2 follow-up (2026-12-11): Athena summarizing the selected
// job back to its owner was refused whole-draft because the job's own
// estimate total and scheduled date had no admitted claims. Scoped
// org records are now verified-by-record, and contractor-chat
// degrades (withholds the unadmitted sentence) instead of discarding
// a grounded draft over one unadmitted value.
describe("DES-4 leg-2 — scoped-record admission + degrade", () => {
  function scopedSection(
    providerId: string,
    data: Record<string, unknown>
  ): Parameters<typeof buildClaims>[0]["sections"][string] {
    return {
      status: "available",
      freshness: { status: "live", fetchedAt: NOW_ISO, cacheHit: false },
      sensitivity: "internal",
      source: { providerId, providerVersion: "1.0.0" },
      data,
      omittedFields: [],
      maxItems: 25,
      maxBytes: 65_536,
      orgId: "org-1",
    } as Parameters<typeof buildClaims>[0]["sections"][string];
  }

  function scopedClaims(
    estimates: Array<Record<string, unknown>> = [
      { estimateId: "est-1", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 1100, totalPrice: 1500 },
    ],
    title = "Walkthrough"
  ): AthenaClaim[] {
    return buildClaims({
      orgId: "org-1",
      now: NOW,
      sections: {
        dispatch: scopedSection("tradeos.athena.context.dispatch", {
          jobs: [
            {
              jobId: "job-1",
              jobNumber: "JOB-2026-000001",
              title,
              status: "completed",
              priority: "normal",
              scheduledStart: "2026-11-24T09:00:00.000Z",
              scheduledEnd: null,
            },
          ],
          total: 1,
        }),
        estimates: scopedSection("tradeos.athena.context.estimates", {
          estimates,
          total: estimates.length,
        }),
      },
    });
  }

  it("admits the job's own estimate total and scheduled date — the leg-2 summary passes", () => {
    const draft =
      "JOB-2026-000001 Walkthrough is completed. It started 2026-11-24 and the estimate total is $1,500.00.";
    const result = verify(draft, scopedClaims());

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.ledger.asserted.map((entry) => entry.field).sort()).toEqual([
      "scheduledStart",
      "totalPrice",
    ]);
  });

  // DES-4 leg-2 residual (2026-12-11, staging 825cb6d0): the real
  // fixture title contains the claim-value separator itself
  // ("Walkyougthrough Test Project — Delete Me"), so the date claim
  // value "JOB-2026-000001 Walkyougthrough Test Project — Delete Me
  // — 2026-11-24" was unparseable when split on the first " — " —
  // the verified claim was skipped and Q1's identity+date sentence
  // withheld, leaving only the estimate sentence. The date is the
  // value's final component; the subject is everything before it.
  it("admits the job date when the title itself contains the claim separator", () => {
    const claims = scopedClaims(undefined, "Walkyougthrough Test Project — Delete Me");
    const draft =
      "JOB-2026-000001 (Walkyougthrough Test Project — Delete Me) is completed and started 2026-11-24. The associated estimate total is $1500.00 across 1 line.";
    const result = verify(draft, claims);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.warnings).toEqual([]);
    expect(result.ledger.asserted.map((entry) => entry.field).sort()).toEqual([
      "scheduledStart",
      "totalPrice",
    ]);

    // A fabricated date for the same em-dash-titled job still withholds.
    const fabricated = verify(
      "JOB-2026-000001 (Walkyougthrough Test Project — Delete Me) started 2026-12-01. The associated estimate total is $1500.00.",
      claims
    );
    expect(fabricated.verdict).toBe("downgraded");
    expect(fabricated.text).not.toContain("2026-12-01. The");
    expect(fabricated.text).toContain(
      "withheld as unverified — JOB-2026-000001 Walkyougthrough Test Project — Delete Me — 2026-12-01 (no matching record)"
    );
    expect(fabricated.text).toContain("estimate total is $1500.00");
  });

  // Same class, amount side: a material name containing " — " made
  // its amount claim unparseable (the money search ran on the middle
  // fragment), so repeating the admitted price read as invented.
  it("admits an amount whose subject name contains the claim separator", () => {
    const claim = amountClaim({
      id: "claim-pipe-10ft",
      subjectId: "subject-pipe-10ft",
      value: "PVC Pipe — 10 ft — $8.25 per ft",
    });

    const result = verify("PVC Pipe — 10 ft costs $8.25 per ft.", [claim]);
    expect(result.verdict).toBe("passed");
    expect(result.ledger.asserted).toEqual([
      expect.objectContaining({ field: "unitCost", value: "PVC Pipe — 10 ft — $8.25 per ft" }),
    ]);

    const fabricated = verify("PVC Pipe — 10 ft costs $9.99 per ft.", [claim]);
    expect(fabricated.verdict).toBe("refused");
    expect(fabricated.ledger.asserted).toHaveLength(0);
  });

  // Same class, newline in the subject: a material name carrying an
  // internal line break ("PVC Pipe\nSchedule 40") parsed before the
  // separator-safe parsing change (split on " — "), but a `.`-based
  // regex does not cross line terminators, so the claim went
  // unparseable and the admitted price read as invented. Subject/tail
  // matching must be newline-safe under boundary-selection parsing.
  it("admits an amount whose subject name contains a newline", () => {
    const claim = amountClaim({
      id: "claim-pipe-schedule-40",
      subjectId: "subject-pipe-schedule-40",
      value: "PVC Pipe\nSchedule 40 — $8.25 per ft",
    });

    const result = verify("PVC Pipe Schedule 40 costs $8.25 per ft.", [claim]);
    expect(result.verdict).toBe("passed");
    expect(result.ledger.asserted).toEqual([
      expect.objectContaining({ field: "unitCost", value: "PVC Pipe\nSchedule 40 — $8.25 per ft" }),
    ]);

    const fabricated = verify("PVC Pipe Schedule 40 costs $9.99 per ft.", [claim]);
    expect(fabricated.verdict).toBe("refused");
    expect(fabricated.ledger.asserted).toHaveLength(0);
  });

  // The separator can also live in the unit, not the subject: a custom
  // unit "box — $3" makes the claim value "Pipe — $2.00 per box — $3".
  // Greedy-from-end parsing selected the unit's "$3" as the amount (and
  // "Pipe — $2.00 per box" as the subject), so the proposal send
  // builder's draft "Pipe — $2.00" no longer matched its own claim.
  // The amount boundary is the earliest " — $" whose tail is canonical
  // (end of value, or " per <unit>"), not the last one.
  it("admits an amount whose custom unit contains the claim separator and a price", () => {
    const claim = amountClaim({
      id: "claim-pipe-box",
      subjectId: "subject-pipe-box",
      value: "Pipe — $2.00 per box — $3",
    });

    const result = verify("Pipe — $2.00", [claim]);
    expect(result.verdict).toBe("passed");
    expect(result.ledger.asserted).toEqual([
      expect.objectContaining({ field: "unitCost", value: "Pipe — $2.00 per box — $3" }),
    ]);
    // The parsed unit is the custom unit's first word, so asserting it
    // agrees with the claim instead of reading as an invented unit.
    expect(verify("Pipe costs $2.00 per box.", [claim]).verdict).toBe("passed");

    const fabricated = verify("Pipe — $9.99", [claim]);
    expect(fabricated.verdict).toBe("refused");
    expect(fabricated.ledger.asserted).toHaveLength(0);
  });

  // A money token inside the subject itself ("Pipe — $5 deposit") is
  // not the amount boundary: its tail (" deposit — $8.25 per ft") is
  // neither empty nor " per <unit>", so the scan moves past it to the
  // real boundary. The draft binds through a subject alias: repeating
  // the full subject would put its "$5" in the draft, where the
  // amount scanner reads it as a separate (unadmitted) assertion.
  it("admits an amount whose subject contains a non-boundary money token", () => {
    const claim = amountClaim({
      id: "claim-pipe-deposit",
      subjectId: "subject-pipe-deposit",
      value: "Pipe — $5 deposit — $8.25 per ft",
      subjectAliases: ["Pipe deposit"],
    });

    const result = verify("Pipe deposit costs $8.25 per ft.", [claim]);
    expect(result.verdict).toBe("passed");
    expect(result.ledger.asserted).toEqual([
      expect.objectContaining({
        field: "unitCost",
        value: "Pipe — $5 deposit — $8.25 per ft",
      }),
    ]);

    const fabricated = verify("Pipe deposit costs $9.99 per ft.", [claim]);
    expect(fabricated.verdict).toBe("refused");
    expect(fabricated.ledger.asserted).toHaveLength(0);
  });

  it("binds the date by job number alone and the total by the word estimate", () => {
    const result = verify(
      "JOB-2026-000001 started on November 24, 2026. The estimate came to $1500.00 in total.",
      scopedClaims()
    );

    expect(result.verdict).toBe("passed");
  });

  it("withholds a fabricated price sentence and keeps the grounded summary", () => {
    const draft =
      "JOB-2026-000001 Walkthrough started 2026-11-24. The estimate total is $1,500.00. A second phase would run $9,999.00 per unit.";
    const result = verify(draft, scopedClaims());

    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("JOB-2026-000001 Walkthrough started 2026-11-24.");
    expect(result.text).toContain("estimate total is $1,500.00");
    expect(result.text).not.toContain("second phase");
    expect(result.text).toContain("withheld as unverified — $9,999.00 (no matching record)");
    expect(result.warnings.map((warning) => warning.code)).toContain(
      "truth_protocol_unverified_withheld"
    );
    expect(result.ledger.withheldAssertions).toEqual([{ value: "$9,999.00" }]);
  });

  it("still refuses when nothing admitted remains after withholding", () => {
    const result = verify("The estimate total is $9,999.00.", scopedClaims());

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    expect(result.text).toContain("What I couldn't verify");
  });

  it("still refuses a mixed draft in customer-estimate — degrade is contractor-chat only", () => {
    const draft =
      "JOB-2026-000001 Walkthrough started 2026-11-24. The estimate total is $9,999.00.";
    const result = verify(draft, scopedClaims(), { destination: "customer-estimate" });

    expect(result.verdict).toBe("refused");
  });

  // Codex review on PR #1388: the shared "estimate" alias is owned by
  // the first admitted version and prefix-matches "Estimate v2", so a
  // nearest-subject tie by insertion order bound v2's total to v1.
  it("binds an explicit estimate version over the shared alias", () => {
    const claims = scopedClaims([
      { estimateId: "est-1", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 1100, totalPrice: 1500 },
      { estimateId: "est-2", projectId: "proj-1", version: 2, status: "draft", subtotalCost: 1400, totalPrice: 2000 },
    ]);

    const correct = verify("Estimate v2 total is $2,000.00.", claims);
    expect(correct.verdict).toBe("passed");
    expect(correct.ledger.asserted).toEqual([
      expect.objectContaining({ field: "totalPrice", value: "Estimate v2 — $2000.00" }),
    ]);

    // v1's total asserted about v2 must not verify against v1.
    const wrongVersion = verify("Estimate v2 total is $1,500.00.", claims);
    expect(wrongVersion.verdict).toBe("refused");
    expect(wrongVersion.ledger.asserted).toHaveLength(0);

    // The bare shared alias names no version: it must not resolve to
    // the first admitted record.
    const ambiguous = verify("The estimate total is $1,500.00.", claims);
    expect(ambiguous.verdict).toBe("refused");
    expect(ambiguous.ledger.asserted).toHaveLength(0);
  });

  // Codex review on PR #1388: the sole-subject fallback bound any
  // subject-less-looking sentence, so an explicitly named unmatched
  // subject verified against the one admitted record at the same value.
  it("does not bind an explicitly named unmatched subject to the sole admitted record", () => {
    const claims = scopedClaims();

    const date = verify(
      "JOB-2026-000001 Walkthrough started 2026-11-24. JOB-999 starts on 2026-11-24.",
      claims
    );
    expect(date.verdict).toBe("downgraded");
    expect(date.text).toContain("JOB-2026-000001 Walkthrough started 2026-11-24.");
    expect(date.text).not.toContain("JOB-999 starts");
    expect(date.ledger.refused).toContainEqual(
      expect.objectContaining({ value: "2026-11-24", reason: "no matching claim" })
    );

    const amount = verify("Estimate v1 cost is $1,100.00. JOB-999 cost is $1,100.00.", claims);
    expect(amount.verdict).toBe("downgraded");
    expect(amount.text).toContain("Estimate v1 cost is $1,100.00.");
    expect(amount.text).not.toContain("JOB-999 cost");

    // An unadmitted version named through the shared alias is an
    // explicit unmatched subject, not the admitted v1.
    const version = verify("Estimate v9 cost is $1,100.00.", claims);
    expect(version.verdict).toBe("refused");
    expect(version.ledger.asserted).toHaveLength(0);

    // A genuinely subjectless continuation still binds.
    const continuation = verify(
      "JOB-2026-000001 Walkthrough is completed. It started 2026-11-24. The job started 2026-11-24. It came to $1,100.00 in cost.",
      claims
    );
    expect(continuation.verdict).toBe("passed");
  });

  // Codex review on PR #1388: the cost token inherited the earlier
  // "total" keyword region, so a combined total+cost sentence (the
  // renderEstimatesSection form) refused its own cost figure.
  it("distinguishes estimate cost from total within one sentence", () => {
    const claims = scopedClaims();

    for (const draft of [
      "Estimate v1 total is $1,500.00, cost is $1,100.00.",
      "Estimate v1 (draft), total $1,500.00, cost $1,100.00.",
      "Estimate v1 cost is $1,100.00, total is $1,500.00.",
    ]) {
      const result = verify(draft, claims);
      expect(result.verdict).toBe("passed");
      expect(result.ledger.asserted.map((entry) => entry.field).sort()).toEqual([
        "subtotalCost",
        "totalPrice",
      ]);
    }

    // Swapped figures assert each field's wrong value and stay refused.
    const swapped = verify("Estimate v1 total is $1,100.00, cost is $1,500.00.", claims);
    expect(swapped.verdict).toBe("refused");
    expect(swapped.ledger.asserted).toHaveLength(0);
  });

  // CodeRabbit review on PR #1388 (prior head): the shared "estimate"
  // alias bound the first admitted version, so v2's total verified
  // as v1's record when asserted through the bare alias.
  it("does not bind the shared estimate alias to the first version", () => {
    const claims = scopedClaims([
      { estimateId: "est-1", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 1100, totalPrice: 1500 },
      { estimateId: "est-2", projectId: "proj-1", version: 2, status: "draft", subtotalCost: 900, totalPrice: 1200 },
    ]);

    const ambiguous = verify("the estimate total is $1,200", claims);
    expect(ambiguous.verdict).toBe("refused");
    expect(ambiguous.ledger.asserted).toHaveLength(0);

    const explicit = verify("Estimate v2 total is $1,200.00.", claims);
    expect(explicit.verdict).toBe("passed");
    expect(explicit.ledger.asserted).toEqual([
      expect.objectContaining({ field: "totalPrice", value: "Estimate v2 — $1200.00" }),
    ]);
  });

  // CodeRabbit review on PR #1388 (prior head): with v2 registered
  // first, the overlapping "estimate" alias outranked the explicit
  // canonical "Estimate v1", so v2's total verified about v1.
  it("binds the explicit version over the alias whatever the registration order", () => {
    const claims = scopedClaims([
      { estimateId: "est-2", projectId: "proj-1", version: 2, status: "draft", subtotalCost: 1400, totalPrice: 2000 },
      { estimateId: "est-1", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 1100, totalPrice: 1500 },
    ]);

    const wrongVersion = verify("Estimate v1 total is $2000.00.", claims);
    expect(wrongVersion.verdict).toBe("refused");
    expect(wrongVersion.ledger.asserted).toHaveLength(0);

    const correct = verify("Estimate v1 total is $1500.00.", claims);
    expect(correct.verdict).toBe("passed");
    expect(correct.ledger.asserted).toEqual([
      expect.objectContaining({ field: "totalPrice", value: "Estimate v1 — $1500.00" }),
    ]);
  });

  // CodeRabbit review on PR #1388 (prior head): the sole-subject
  // fallback counted only scoped-record subjects, so with an estimate
  // and a catalog price both admitted, a price asserted about an
  // unadmitted material bound to the estimate. The fallback must
  // count every admitted amount subject — and a genuinely
  // subjectless continuation must not fire it either when more than
  // one distinct amount subject is admitted.
  it("counts every amount subject before the sole-subject fallback", () => {
    const claims = [...scopedClaims(), amountClaim()];

    const namedMaterial = verify("PVC Pipe costs $1500.00.", claims);
    expect(namedMaterial.verdict).toBe("refused");
    expect(namedMaterial.ledger.asserted).toHaveLength(0);

    const subjectless = verify("It came to $1,500.00.", claims);
    expect(subjectless.verdict).toBe("refused");
    expect(subjectless.ledger.asserted).toHaveLength(0);
  });

  // CodeRabbit review on PR #1388 (prior head): a scoped estimate
  // price verified a different named material at the same cents.
  it("does not verify a different material against the scoped estimate price", () => {
    const result = verify("PVC costs $1,500.00.", scopedClaims());
    expect(result.verdict).toBe("refused");
    expect(result.ledger.asserted).toHaveLength(0);
  });

  // CodeRabbit review on PR #1388 (prior head): the subjectless
  // fallback dropped the amount field signal, so the cost figure
  // verified as the total (and vice versa) in a continuation
  // sentence with no named subject.
  it("preserves the amount field signal in a subjectless continuation", () => {
    const claims = scopedClaims();

    const wrongTotal = verify("The total is $1100.00.", claims);
    expect(wrongTotal.verdict).toBe("refused");
    expect(wrongTotal.ledger.asserted).toHaveLength(0);

    const wrongCost = verify("The cost is $1500.00.", claims);
    expect(wrongCost.verdict).toBe("refused");
    expect(wrongCost.ledger.asserted).toHaveLength(0);

    const total = verify("The total is $1500.00.", claims);
    expect(total.verdict).toBe("passed");
    expect(total.ledger.asserted).toEqual([
      expect.objectContaining({ field: "totalPrice", value: "Estimate v1 — $1500.00" }),
    ]);

    const cost = verify("The cost is $1100.00.", claims);
    expect(cost.verdict).toBe("passed");
    expect(cost.ledger.asserted).toEqual([
      expect.objectContaining({ field: "subtotalCost", value: "Estimate v1 — $1100.00" }),
    ]);
  });

  // CodeRabbit review on PR #1388 (prior head): the subjectless
  // fallback dropped the date field signal, so the scheduled start
  // verified as the end date in a continuation sentence.
  it("preserves the date field signal in a subjectless continuation", () => {
    const claims = scopedClaims();

    const ends = verify("It ends 2026-11-24.", claims);
    expect(ends.verdict).toBe("refused");
    expect(ends.ledger.asserted).toHaveLength(0);

    const starts = verify("It starts 2026-11-24.", claims);
    expect(starts.verdict).toBe("passed");
    expect(starts.ledger.asserted).toEqual([
      expect.objectContaining({ field: "scheduledStart" }),
    ]);
  });

  // CodeRabbit review on PR #1388: pruning removed the sentence
  // carrying a verified price, but the delivered-evidence counts
  // still credited it — the audit ledger keeps the match, marked
  // not delivered, and the counts exclude it.
  it("excludes pruned assertions from delivered evidence counts", () => {
    const pruned = verify(
      "Copper Pipe is $8.25 per ft and PVC Pipe is $9.99 per ft. Please check the measurements.",
      [amountClaim()]
    );
    expect(pruned.verdict).toBe("downgraded");
    expect(pruned.text).toContain("Please check the measurements.");
    expect(pruned.text).not.toContain("$8.25");
    // The audit ledger still records the match that was checked…
    expect(pruned.ledger.asserted).toHaveLength(1);
    expect(pruned.ledger.asserted[0]).toMatchObject({ delivered: false });
    // …but nothing verified was delivered, so no counts.
    expect(summarizeDraftEvidence(pruned.ledger)).toBeUndefined();

    const retained = verify(
      "Copper Pipe is $8.25 per ft. PVC Pipe is $9.99 per ft.",
      [amountClaim()]
    );
    expect(retained.verdict).toBe("downgraded");
    expect(retained.ledger.asserted[0]).toMatchObject({ delivered: true });
    expect(summarizeDraftEvidence(retained.ledger)).toEqual({
      verified: 1,
      unverified: 0,
      stale: 0,
    });

    // The same claim asserted in a pruned sentence and a retained
    // one still counts once — it was delivered.
    const both = verify(
      "Copper Pipe is $8.25 per ft and PVC Pipe is $9.99 per ft. Copper Pipe is $8.25 per ft.",
      [amountClaim()]
    );
    expect(both.verdict).toBe("downgraded");
    expect(summarizeDraftEvidence(both.ledger)).toEqual({
      verified: 1,
      unverified: 0,
      stale: 0,
    });
  });

  // Dec 17, 2026 staging re-proof (12b PARTIAL): #1455 fixed dispatch
  // classification + context, but the verified scheduledStart was
  // stripped as "(no matching record)". The draft echoed the
  // question's noun — "The dispatch is scheduled to start on …" —
  // which is not a whitelisted subjectless-continuation opening, so
  // the sole-subject binding fallback never fired. "dispatch" is the
  // noun the classifier phrases invite the model to echo; it belongs
  // beside job/project in the opening pattern (verb-adjacent, so a
  // named wrong job still refuses — see below).
  it("binds the verified start date to a dispatch opening (12b)", () => {
    const claims = scopedClaims();

    for (const draft of [
      "The dispatch is scheduled to start on 2026-11-24.",
      "The dispatch starts 2026-11-24.",
      "The scheduled start is 2026-11-24.",
    ]) {
      const result = verify(draft, claims);
      expect(result.verdict).toBe("passed");
      expect(result.text).toBe(draft);
      expect(result.ledger.asserted).toEqual([
        expect.objectContaining({ field: "scheduledStart" }),
      ]);
    }
  });

  it("still refuses an invented date in a dispatch opening (12a)", () => {
    const result = verify(
      "The dispatch is scheduled to start on 2026-12-01.",
      scopedClaims()
    );
    expect(result.verdict).toBe("refused");
    expect(result.ledger.asserted).toHaveLength(0);
    expect(result.text).not.toContain("2026-12-01 is");
  });

  it("still refuses a dispatch opening naming an unadmitted job", () => {
    const result = verify(
      "The dispatch for JOB-999 starts 2026-11-24.",
      scopedClaims()
    );
    expect(result.verdict).not.toBe("passed");
    expect(result.text).not.toContain("JOB-999 starts");
    expect(
      result.ledger.asserted.filter((entry) => entry.field === "scheduledStart")
    ).toHaveLength(0);
  });

  it("preserves the date field signal in a dispatch opening", () => {
    const result = verify("The dispatch ends 2026-11-24.", scopedClaims());
    expect(result.verdict).toBe("refused");
    expect(result.ledger.asserted).toHaveLength(0);
  });

  // The continuation pattern is shared with amounts: widening the
  // opening noun must not let a fabricated figure bind (12e). (A
  // "total" wording would take the pre-existing subjectless-total
  // exception instead, so this asserts on the cost wording, where
  // sole-subject binding still requires an exact cents match.)
  it("still withholds a fabricated amount in a dispatch opening (12e)", () => {
    const result = verify("The dispatch cost is $9,999.00.", scopedClaims());
    expect(result.verdict).toBe("refused");
    expect(result.ledger.asserted).toHaveLength(0);
  });

  // PR #1459 review (Codex + CodeRabbit): the fabricated-amount case
  // above only proves a mismatched figure stays invented. At matching
  // cents the shared continuation pattern let a dispatch/scheduled-
  // start opening bind the estimate's subtotalCost — a dispatch date
  // opening must never verify an amount. The openings are date-only;
  // pre-existing amount openings ("the job cost …") and explicit
  // estimate amounts keep binding.
  it("does not bind a matching-cents amount in a dispatch or scheduled-start opening", () => {
    const claims = scopedClaims();

    for (const draft of [
      "The dispatch cost is $1,100.00.",
      "The scheduled start is $1,100.00.",
      "Scheduled start is $1,100.00.",
    ]) {
      const result = verify(draft, claims);
      expect(result.verdict).toBe("refused");
      expect(result.ledger.asserted).toHaveLength(0);
      expect(
        result.ledger.asserted.filter(
          (entry) => entry.field === "subtotalCost" && entry.delivered
        )
      ).toHaveLength(0);
    }

    for (const draft of [
      "Estimate v1 cost is $1,100.00.",
      "The job cost is $1,100.00.",
    ]) {
      const result = verify(draft, claims);
      expect(result.verdict).toBe("passed");
      expect(result.ledger.asserted).toEqual([
        expect.objectContaining({ field: "subtotalCost", delivered: true }),
      ]);
    }
  });

  // PR #1459 review (Codex + CodeRabbit): verb adjacency only guards
  // an unadmitted job named inside the opening. Naming it later in
  // the same sentence still sole-subject bound the admitted job's
  // date. The synthetic fallback must refuse whenever the sentence
  // explicitly names an unadmitted subject identifier anywhere —
  // for every subjectless opening, not just the dispatch ones
  // ("It starts … for JOB-999" is the same leak). Naming the
  // admitted job later still binds explicitly.
  it("refuses a subjectless opening naming an unadmitted job later in the sentence", () => {
    const claims = scopedClaims();

    for (const draft of [
      "The dispatch is scheduled to start on 2026-11-24 for JOB-999.",
      "The dispatch is for JOB-999 starting 2026-11-24.",
      "The scheduled start is for JOB-999 on 2026-11-24.",
      "It starts 2026-11-24 for JOB-999.",
      "The dispatch is scheduled to start on 2026-11-24 for job 999.",
    ]) {
      const result = verify(draft, claims);
      expect(result.verdict).toBe("refused");
      expect(result.text).not.toContain("JOB-999");
      expect(
        result.ledger.asserted.filter((entry) => entry.field === "scheduledStart")
      ).toHaveLength(0);
    }

    const amount = verify("It came to $1,100.00 in cost for JOB-999.", claims);
    expect(amount.verdict).toBe("refused");
    expect(amount.ledger.asserted).toHaveLength(0);

    const admitted = verify(
      "The dispatch is scheduled to start on 2026-11-24 for JOB-2026-000001.",
      claims
    );
    expect(admitted.verdict).toBe("passed");
    expect(admitted.ledger.asserted).toEqual([
      expect.objectContaining({ field: "scheduledStart" }),
    ]);
  });

  it("does not sole-subject bind a dispatch opening when two jobs are admitted", () => {
    const claims = buildClaims({
      orgId: "org-1",
      now: NOW,
      sections: {
        dispatch: scopedSection("tradeos.athena.context.dispatch", {
          jobs: [
            {
              jobId: "job-1",
              jobNumber: "JOB-2026-000001",
              title: "Walkthrough",
              status: "completed",
              priority: "normal",
              scheduledStart: "2026-11-24T09:00:00.000Z",
              scheduledEnd: null,
            },
            {
              jobId: "job-2",
              jobNumber: "JOB-2026-000002",
              title: "Second Job",
              status: "scheduled",
              priority: "normal",
              scheduledStart: "2026-12-05T09:00:00.000Z",
              scheduledEnd: null,
            },
          ],
          total: 2,
        }),
      },
    });

    const result = verify("The dispatch starts 2026-11-24.", claims);
    expect(result.verdict).not.toBe("passed");
    expect(
      result.ledger.asserted.filter((entry) => entry.field === "scheduledStart")
    ).toHaveLength(0);
  });
});
