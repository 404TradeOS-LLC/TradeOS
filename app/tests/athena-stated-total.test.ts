import { parseScopeItemsForStatedTotal } from "../modules/ai-estimate-assist/scopeItems";
import {
  CROWELL_STATED_TOTAL,
  CROWELL_STATED_TOTAL_LINES,
  CROWELL_STATED_TOTAL_PLUG,
  CROWELL_STATED_TOTAL_SCOPE,
} from "../modules/athena-eval/fixtures";
import { buildClaims, buildOwnerStatedFacts, OWNER_STATED_LABEL, OWNER_STATED_REASON } from "../modules/athena-kernel/claims";
import { verifyDraftClaims } from "../modules/athena-kernel/truthprotocol";
import {
  buildStatedTotal,
  buildStatedTotalSourceKey,
  computeStatedTotalVariance,
  isOwnerStatedSourceKey,
  parseOwnerStatedClauseIndex,
} from "../modules/estimate-engine/statedTotal";

// Stated-total estimate path (fix-list item 17, part 2; design
// docs/athena/roadmap/stated-total-estimate-design.md). The Crowell
// Condo #3 numbers are the design's worked case (Billy's word, Dec 3,
// 2026): 7 lines summing to exactly $700.00, touch-ups 3.875 hrs ×
// $40 = $155 with the contractor-named $75 plug. The 3.875 must NOT be
// "fixed" to 4 hrs — that would total $705 and contradict the $700
// scope total.

const CROWELL_LINES = CROWELL_STATED_TOTAL_LINES.map(({ clauseIndex, description, quantity, unitOfMeasure, unitCost }) => ({
  clauseIndex,
  description,
  quantity,
  unitOfMeasure,
  unitCost,
}));

function buildOwnerStatedClaims(now: Date) {
  return buildClaims({
    sections: {},
    orgId: "org-test",
    userFacts: buildOwnerStatedFacts({
      statedTotal: CROWELL_STATED_TOTAL,
      lines: CROWELL_STATED_TOTAL_LINES,
      sourceId: "estimate:test",
      statedAt: "2026-12-03",
    }),
    now,
  });
}

function crowellDraftText(): string {
  return [
    ...CROWELL_STATED_TOTAL_LINES.map((line) => `${line.description} — $${line.lineCost.toFixed(2)}`),
    `Total: $${CROWELL_STATED_TOTAL.toFixed(2)}`,
  ].join("\n");
}

describe("stated-total scope parser", () => {
  it("parses the Crowell numbered scope into 7 clauses; quantity-less clauses are kept as qty-1 lines", () => {
    const parsed = parseScopeItemsForStatedTotal(CROWELL_STATED_TOTAL_SCOPE);
    expect(parsed).toHaveLength(7);
    expect(parsed.map((item) => item.index)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(parsed.map((item) => [item.quantity, item.unit])).toEqual([
      [1, "EA"],
      [600, "SF"],
      [1, "EA"],
      [11, "EA"],
      [5, "HR"], // "up to 5 labor hrs" is hours, not a count of 5 items (#1456)
      [1, "EA"],
      [1, "EA"],
    ]);
    // Commas inside a clause never split it.
    expect(parsed[1].text).toContain("vacuum + damp-mop");
    expect(parsed[1].text).toContain("~600 SF");
    expect(parsed[4].text).toContain("5 labor hrs");
  });

  it("splits on semicolons and newlines, never on commas", () => {
    const parsed = parseScopeItemsForStatedTotal("Tub deep clean, scrub and rinse; Floor cleanup, vacuum + mop\nFinal detail cleaning");
    expect(parsed).toHaveLength(3);
    expect(parsed[0].text).toContain("scrub and rinse");
    expect(parsed[2].quantity).toBe(1);
    expect(parsed[2].unit).toBe("EA");
  });

  it("keeps a quantity-less clause instead of dropping it", () => {
    const parsed = parseScopeItemsForStatedTotal("1. Final detail cleaning");
    expect(parsed).toHaveLength(1);
    expect(parsed[0].quantity).toBe(1);
    expect(parsed[0].unit).toBe("EA");
  });
});

describe("stated-total builder", () => {
  it("builds the Crowell $700 estimate: 7 lines, variance $0, touch-ups 3.875 hrs with the $75 plug", () => {
    const built = buildStatedTotal({
      statedTotal: CROWELL_STATED_TOTAL,
      lines: CROWELL_LINES,
      plugLine: CROWELL_STATED_TOTAL_PLUG,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.sum).toBe(700);
    expect(built.variance).toEqual({ stated: 700, sum: 700, difference: 0 });
    expect(built.lines.map((line) => line.lineCost)).toEqual([120, 80, 60, 165, 155, 80, 40]);
    const touchUps = built.lines.find((line) => line.clauseIndex === 5);
    expect(touchUps?.quantity).toBe(3.875);
    expect(touchUps?.lineCost).toBe(155);
    expect(touchUps?.plug).toEqual({ amount: 75, reason: CROWELL_STATED_TOTAL_PLUG.reason });
    // The plug is provenance, not arithmetic: the line already carries
    // the plugged amount (3.875 hrs × $40); the plug changes nothing.
    expect(built.lines.filter((line) => line.plug !== undefined)).toHaveLength(1);
  });

  it("refuses the as-first-dictated lines: $625 against $700, variance $75", () => {
    const built = buildStatedTotal({
      statedTotal: CROWELL_STATED_TOTAL,
      lines: CROWELL_LINES.map((line) => (line.clauseIndex === 5 ? { ...line, quantity: 2 } : line)),
    });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.code).toBe("variance");
    expect(built.sum).toBe(625);
    expect(built.difference).toBe(75);
  });

  it("refuses with no-total when no total was stated; no total is invented", () => {
    const built = buildStatedTotal({ statedTotal: null, lines: CROWELL_LINES });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.code).toBe("no-total");
  });

  it("refuses with no-lines when no per-line amounts were supplied", () => {
    const built = buildStatedTotal({ statedTotal: 700, lines: [] });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.code).toBe("no-lines");
  });

  it("refuses contractor-supplied materials instead of treating them as labor", () => {
    const withMaterials = buildStatedTotal({ statedTotal: 700, lines: CROWELL_LINES, includesMaterials: true });
    expect(withMaterials.ok).toBe(false);
    if (withMaterials.ok) return;
    expect(withMaterials.code).toBe("materials");
    const materialLine = buildStatedTotal({
      statedTotal: 700,
      lines: CROWELL_LINES.map((line) => (line.clauseIndex === 1 ? { ...line, costType: "material" } : line)),
    });
    expect(materialLine.ok).toBe(false);
    if (materialLine.ok) return;
    expect(materialLine.code).toBe("materials");
  });

  it("refuses a plug naming a clause with no supplied line", () => {
    const built = buildStatedTotal({
      statedTotal: 700,
      lines: CROWELL_LINES,
      plugLine: { clauseIndex: 9, amount: 75, reason: "No such clause." },
    });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.code).toBe("plug");
  });

  it("refuses invalid lines: zero quantity, duplicate clause", () => {
    const zeroQuantity = buildStatedTotal({
      statedTotal: 700,
      lines: [{ ...CROWELL_LINES[0], quantity: 0 }],
    });
    expect(zeroQuantity.ok).toBe(false);
    if (zeroQuantity.ok) return;
    expect(zeroQuantity.code).toBe("invalid");
    const duplicate = buildStatedTotal({
      statedTotal: 700,
      lines: [CROWELL_LINES[0], CROWELL_LINES[0]],
    });
    expect(duplicate.ok).toBe(false);
    if (duplicate.ok) return;
    expect(duplicate.code).toBe("invalid");
  });

  it("variance is stated minus sum, round2 cents; a one-cent remainder is a variance", () => {
    expect(computeStatedTotalVariance(700, 625)).toBe(75);
    expect(computeStatedTotalVariance(700, 700)).toBe(0);
    expect(computeStatedTotalVariance(100, 99.99)).toBe(0.01);
    // A one-cent shortfall still refuses the build — variance is never
    // silently rounded away.
    const oneCentShort = buildStatedTotal({
      statedTotal: 700,
      lines: CROWELL_LINES.map((line) => (line.clauseIndex === 7 ? { ...line, unitCost: 39.99 } : line)),
    });
    expect(oneCentShort.ok).toBe(false);
    if (oneCentShort.ok) return;
    expect(oneCentShort.code).toBe("variance");
    expect(oneCentShort.difference).toBe(0.01);
  });
});

describe("stated-total source keys", () => {
  it("builds, recognizes, and parses owner-stated source keys", () => {
    const key = buildStatedTotalSourceKey("est-1", 5);
    expect(key).toBe("athena:stated-total:v1:est-1:5");
    expect(isOwnerStatedSourceKey(key)).toBe(true);
    expect(parseOwnerStatedClauseIndex(key)).toBe(5);
    expect(isOwnerStatedSourceKey("catalog:assembly:xyz")).toBe(false);
    expect(parseOwnerStatedClauseIndex("catalog:assembly:xyz")).toBeNull();
    expect(parseOwnerStatedClauseIndex(null)).toBeNull();
  });
});

describe("owner-stated claims", () => {
  it("admits the stated total and lines as unverified owner-stated claims with the contractor label", () => {
    const facts = buildOwnerStatedFacts({
      statedTotal: CROWELL_STATED_TOTAL,
      lines: CROWELL_STATED_TOTAL_LINES,
      sourceId: "estimate:test",
      statedAt: "2026-12-03",
    });
    expect(facts).toHaveLength(8);
    expect(facts[0]).toMatchObject({ kind: "amount", field: "statedTotal", evidenceKind: "owner-stated" });
    expect(facts[1]).toMatchObject({
      kind: "amount",
      field: "lineAmount",
      evidenceKind: "owner-stated",
      sourceId: "estimate:test:clause-1",
    });

    const claims = buildOwnerStatedClaims(new Date("2026-12-03T00:00:00.000Z"));
    expect(claims).toHaveLength(8);
    for (const claim of claims) {
      expect(claim.state).toBe("unverified");
      expect(claim.reason).toBe(OWNER_STATED_REASON);
      expect(claim.evidence).toHaveLength(1);
      expect(claim.evidence[0].kind).toBe("owner-stated");
      expect(claim.evidence[0].asOfDate).toBe("2026-12-03");
    }
    expect(OWNER_STATED_LABEL).toBe("Contractor-stated — confirm before quoting");
  });

  it("goes stale after 12 months (D1 labor staleness), total included", () => {
    const claims = buildOwnerStatedClaims(new Date("2027-12-04T00:00:00.000Z"));
    expect(claims).toHaveLength(8);
    for (const claim of claims) {
      expect(claim.state).toBe("stale");
      expect(claim.reason).toBe("rate older than 12 months");
    }
  });

  it("stays fresh inside 12 months", () => {
    const claims = buildOwnerStatedClaims(new Date("2027-06-01T00:00:00.000Z"));
    for (const claim of claims) {
      expect(claim.state).toBe("unverified");
    }
  });
});

describe("truth protocol owner-stated gate", () => {
  it("downgrades owner-stated amounts in contractor chat, labelled", () => {
    const result = verifyDraftClaims(crowellDraftText(), buildOwnerStatedClaims(new Date("2026-12-03T00:00:00.000Z")), {
      destination: "contractor-chat",
    });
    expect(result.verdict).toBe("downgraded");
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_unverified_claim")).toBe(true);
  });

  it("refuses owner-stated amounts in a customer estimate before review", () => {
    const result = verifyDraftClaims(crowellDraftText(), buildOwnerStatedClaims(new Date("2026-12-03T00:00:00.000Z")), {
      destination: "customer-estimate",
      ownerStatedGate: { reviewComplete: false, varianceZero: true },
    });
    expect(result.verdict).toBe("refused");
  });

  it("passes a customer estimate, labelled, once reviewed with variance $0", () => {
    const result = verifyDraftClaims(crowellDraftText(), buildOwnerStatedClaims(new Date("2026-12-03T00:00:00.000Z")), {
      destination: "customer-estimate",
      ownerStatedGate: { reviewComplete: true, varianceZero: true },
    });
    expect(result.verdict).toBe("passed");
    expect(result.warnings.some((warning) => warning.code === "truth_protocol_owner_stated_label")).toBe(true);
  });

  it("still refuses when reviewed but the variance is not $0", () => {
    const result = verifyDraftClaims(crowellDraftText(), buildOwnerStatedClaims(new Date("2026-12-03T00:00:00.000Z")), {
      destination: "customer-estimate",
      ownerStatedGate: { reviewComplete: true, varianceZero: false },
    });
    expect(result.verdict).toBe("refused");
  });
});
