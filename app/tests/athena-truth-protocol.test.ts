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

import { verifyDraftClaims, TRUTH_PROTOCOL_DECISION_TABLE } from "../modules/athena-kernel/truthprotocol";
import { attachClaimsToContextUsed } from "../modules/athena-kernel/claims";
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

  describe("supported assertion forms (post-merge risk: define them, don't imply more)", () => {
    it("does not scan dates or named facts in Slice 3 — they are AIE-005's scope", () => {
      // A draft inventing a date passes the Slice 3 gate: dates are not a
      // supported assertion form yet. This test pins the gap so a later
      // slice cannot silently claim coverage it does not have.
      const result = verify("The permit was issued on 2026-11-01.", [amountClaim()]);

      expect(result.verdict).toBe("passed");
    });

    it("does not refuse a measurement when no measurement claim is admitted — the kind is unscanned then", () => {
      const result = verify("The patio is 200 SF.", [amountClaim()]);

      expect(result.verdict).toBe("passed");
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

      expect(result.verdict).toBe("refused");
      expect(result.refusalCode).toBe("truth_protocol_refusal");
      // The valid Copper Pipe assertion stays matched; only the PVC price
      // is refused.
      expect(result.ledger.asserted).toHaveLength(1);
      expect(result.ledger.refused).toHaveLength(1);
      expect(result.ledger.refused[0].value).toBe("$8.25");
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
