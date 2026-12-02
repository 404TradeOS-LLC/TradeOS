// AIE-004 Truth Protocol gates (AIE-003 Slice 3) — Gate 2 output verification.
//
// Failing-test-first per docs/athena/roadmap/aie-003-evidence-contracts-design.md
// §9 Slice 3 and §5.2. `verifyDraftClaims` is deterministic exact-match only:
// no model call, no model judge. A draft assertion matches a claim only when
// the claim's assertable value appears together with its subject's rendered
// name in the same sentence or line — a bare value admitted for one subject
// never validates an assertion about another.
import { verifyDraftClaims } from "../modules/athena-kernel/truthprotocol";
import type { AthenaClaim, EvidenceSource } from "../modules/athena-kernel/types";

const ORG_ID = "org-1";
const NOW = new Date("2026-12-02T07:00:00.000Z");
const NOW_ISO = NOW.toISOString();
// Response time for the derived-total scenario: the input claim's evidence
// expires at 07:30, between assembly (07:00) and response (08:00).
const RESPONSE_NOW = new Date("2026-12-02T08:00:00.000Z");
const INPUT_EXPIRES_AT = new Date("2026-12-02T07:30:00.000Z").toISOString();

function orgEvidence(overrides: Partial<EvidenceSource> = {}): EvidenceSource {
  return {
    kind: "org-record",
    providerId: "tradeos.athena.context.costbook",
    providerVersion: "1.0.0",
    sourceId: "material-copper-pipe",
    fetchedAt: NOW_ISO,
    expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
    asOfDate: "2026-11-20T00:00:00.000Z",
    provenanceStatus: "documented",
    orgId: ORG_ID,
    ...overrides,
  };
}

function referenceEvidence(overrides: Partial<EvidenceSource> = {}): EvidenceSource {
  return {
    kind: "knowledge-reference",
    providerId: "tradeos.athena.context.knowledge-engine",
    providerVersion: "1.0.0",
    sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
    fetchedAt: NOW_ISO,
    expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
    provenanceStatus: "unverified-legacy",
    orgId: null,
    ...overrides,
  };
}

function claim(overrides: Partial<AthenaClaim> & { id: string }): AthenaClaim {
  return {
    kind: "amount",
    subjectId: "subject-copper-pipe",
    field: "unitCost",
    value: "Copper Pipe — $8.25 per ft",
    evidence: [orgEvidence()],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

/** A documented org price: the only `verified` amount in these tests. */
function verifiedCopperClaim(): AthenaClaim {
  return claim({ id: "claim-copper-verified" });
}

/** The same copper price admitted at $2.10, for the subject-binding test. */
function verifiedCopperAt210Claim(): AthenaClaim {
  return claim({
    id: "claim-copper-210",
    value: "Copper Pipe — $2.10 per ft",
    evidence: [orgEvidence({ sourceId: "material-copper-pipe" })],
  });
}

/** A KE reference price: capped at `unverified` (§4.3). */
function unverifiedSteelStudClaim(): AthenaClaim {
  return claim({
    id: "claim-steel-stud-unverified",
    subjectId: "subject-steel-stud",
    value: "3-5/8 Inch 20 Gauge Steel Stud Install — $1.98 per LF",
    state: "unverified",
    reason: "reference data, confirm before quoting",
    evidence: [referenceEvidence()],
  });
}

/** Two admitted records disagreeing on the same subject + field (§4). */
function conflictingCopperClaims(): AthenaClaim[] {
  return [
    claim({ id: "claim-copper-org" }),
    claim({
      id: "claim-copper-reference",
      value: "Copper Pipe — $9.50 per ft",
      state: "conflicting",
      reason: "evidence disagrees on this price",
      evidence: [referenceEvidence({ sourceId: "knowledge:copper-pipe-ref" })],
    }),
  ];
}

/** A verified job status. */
function inProgressStatusClaim(): AthenaClaim {
  return claim({
    id: "claim-job-status",
    kind: "status",
    subjectId: "subject-condo-two",
    field: "jobStatus",
    value: "Condo Two Renovation — in progress",
    state: "verified",
    evidence: [
      orgEvidence({
        providerId: "tradeos.athena.context.dispatch",
        sourceId: "job-condo-two",
      }),
    ],
  });
}

describe("verifyDraftClaims (AIE-004 Truth Protocol, Gate 2)", () => {
  it("(a) refuses a draft asserting a price with no matching claim", () => {
    const result = verifyDraftClaims("Copper Pipe costs $9.99 per ft.", [verifiedCopperClaim()], NOW);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    // The refusal names the unsupported assertion (§5.2).
    expect(result.text).toContain("$9.99");
    expect(result.text).toContain("Copper Pipe");
    expect(result.claimIds).toEqual(["claim-copper-verified"]);
    expect(result.assertedClaimIds).toEqual([]);
  });

  it("(b) downgrades a draft asserting an unverified value as certain", () => {
    const draft = "3-5/8 Inch 20 Gauge Steel Stud Install costs $1.98 per LF.";
    const result = verifyDraftClaims(draft, [unverifiedSteelStudClaim()], NOW);

    expect(result.verdict).toBe("downgraded");
    expect(result.refusalCode).toBeUndefined();
    // The original draft is kept; the qualifier is appended (§5.2).
    expect(result.text.startsWith(draft)).toBe(true);
    expect(result.text).toContain("unverified — reference data, confirm before quoting");
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_unverified_claim")).toBe(true);
    expect(result.assertedClaimIds).toEqual(["claim-steel-stud-unverified"]);
    expect(result.evidenceSourceIds).toEqual(["knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c"]);
  });

  it("(b) does not downgrade an unverified value the draft already labels", () => {
    const draft =
      "3-5/8 Inch 20 Gauge Steel Stud Install costs $1.98 per LF (unverified — reference data, confirm before quoting).";
    const result = verifyDraftClaims(draft, [unverifiedSteelStudClaim()], NOW);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.warnings).toEqual([]);
  });

  it("(c) passes a draft asserting only verified values untouched", () => {
    const draft = "Copper Pipe costs $8.25 per ft.";
    const result = verifyDraftClaims(draft, [verifiedCopperClaim()], NOW);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.warnings).toEqual([]);
    expect(result.assertedClaimIds).toEqual(["claim-copper-verified"]);
  });

  it("(d) refuses a conflicting value with both values presented and no winner selected", () => {
    const result = verifyDraftClaims("Copper Pipe costs $9.50 per ft.", conflictingCopperClaims(), NOW);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_conflict_refusal");
    // Both disputed values are presented (§5.2); neither is asserted.
    expect(result.text).toContain("$8.25");
    expect(result.text).toContain("$9.50");
    expect(result.text).toMatch(/disagree/i);
    expect(result.text).toMatch(/won't pick one/i);
    expect(result.assertedClaimIds).toEqual(["claim-copper-reference"]);
  });

  it("(e) refuses PVC at $2.10 when only a copper price of $2.10 was admitted", () => {
    const result = verifyDraftClaims("PVC costs $2.10 per ft.", [verifiedCopperAt210Claim()], NOW);

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    expect(result.text).toContain("$2.10");
    expect(result.text).toContain("PVC");
  });

  it("(f) refuses a status assertion with no matching status claim", () => {
    const result = verifyDraftClaims(
      "The Condo Two Renovation job is complete.",
      [inProgressStatusClaim()],
      NOW
    );

    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    expect(result.text).toContain("complete");
  });

  it("(f) passes a status assertion that matches the admitted status claim", () => {
    const draft = "The Condo Two Renovation job is in progress.";
    const result = verifyDraftClaims(draft, [inProgressStatusClaim()], NOW);

    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
  });

  it("(g) re-derives a derived total as stale when its input expired between assembly and response", () => {
    const inputClaim = claim({
      id: "claim-copper-input",
      evidence: [orgEvidence({ expiresAt: INPUT_EXPIRES_AT })],
    });
    const derivedTotal: AthenaClaim = {
      id: "claim-estimate-total",
      kind: "amount",
      subjectId: "subject-estimate-total",
      field: "totalPrice",
      value: "Estimate total — $2,351.78",
      evidence: [
        {
          kind: "derived",
          providerId: "tradeos.athena.kernel",
          providerVersion: "1.0.0",
          sourceId: "derived:estimate-total",
          fetchedAt: NOW_ISO,
          provenanceStatus: "documented",
          orgId: ORG_ID,
        },
      ],
      // Verified at assembly: every input was verified then.
      state: "verified",
      derivedAt: NOW_ISO,
      inputClaimIds: ["claim-copper-input"],
    };
    const draft = "The estimate total is $2,351.78.";
    const result = verifyDraftClaims(draft, [derivedTotal, inputClaim], RESPONSE_NOW);

    expect(result.verdict).toBe("downgraded");
    expect(result.text.startsWith(draft)).toBe(true);
    expect(result.text).toContain("stale");
    expect(result.text).toContain("evidence expired 2026-12-02");
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_stale_claim")).toBe(true);
    expect(result.assertedClaimIds).toEqual(["claim-estimate-total"]);
  });

  it("records only claim ids in the ledger fields — no raw draft text", () => {
    const result = verifyDraftClaims("Copper Pipe costs $8.25 per ft.", [verifiedCopperClaim()], NOW);

    expect(result.claimIds).toEqual(["claim-copper-verified"]);
    expect(result.assertedClaimIds).toEqual(["claim-copper-verified"]);
    expect(result.evidenceSourceIds).toEqual(["material-copper-pipe"]);
    for (const field of [result.claimIds, result.assertedClaimIds, result.evidenceSourceIds]) {
      expect(field.join(" ")).not.toContain("Copper Pipe costs");
    }
  });
});
