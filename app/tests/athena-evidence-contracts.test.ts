// AIE-003 Slice 1 — evidence contracts: contract types + claim builder (pure).
//
// Failing-test-first per docs/athena/roadmap/aie-003-evidence-contracts-design.md
// §9 Slice 1, plus the post-merge implementation risks for Slice 1:
// evidence/tenant boundaries, conflict identity and retrieval, budget
// exclusion. Claims are computed and attached only — nothing is rendered or
// enforced in this slice.
import { assembleAthenaContext } from "../modules/athena-context-engine/assembler";
import { createAthenaContextRegistry } from "../modules/athena-context-engine/registry";
import { createCostbookProvider } from "../modules/athena-context-engine/providers/costbookProvider";
import { createKnowledgeEngineProvider } from "../modules/athena-context-engine/providers/knowledgeEngineProvider";
import { searchReferenceCostItems } from "../modules/costbook/knowledgeReferenceSearch";
import type { CostbookService } from "../modules/costbook/service";
import { buildClaims, extractUserSuppliedFacts } from "../modules/athena-kernel/claims";
import { assertValidAthenaClaim } from "../modules/athena-kernel/resultValidation";
import { selectBudgetAdmittedSections } from "../modules/athena-kernel/provider";
import type { AthenaAIContext, AthenaClaim, AthenaProviderSection } from "../modules/athena-kernel/types";

const ORG_ID = "org-1";
const FOREIGN_ORG_ID = "org-2";
const NOW = new Date("2026-12-02T07:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const TTL_MS = 300_000;

function baseFreshness(overrides: Partial<AthenaProviderSection["freshness"]> = {}): AthenaProviderSection["freshness"] {
  return {
    status: "live",
    fetchedAt: NOW_ISO,
    cacheHit: false,
    ttlMs: TTL_MS,
    expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(),
    ...overrides,
  };
}

function costbookSection(
  data: Record<string, unknown>,
  overrides: Partial<AthenaProviderSection> = {}
): AthenaProviderSection {
  return {
    status: "available",
    freshness: baseFreshness(),
    sensitivity: "internal",
    source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
    data,
    omittedFields: [],
    maxItems: 6,
    maxBytes: 65_536,
    orgId: ORG_ID,
    ...overrides,
  };
}

function knowledgeSection(
  data: Record<string, unknown>,
  overrides: Partial<AthenaProviderSection> = {}
): AthenaProviderSection {
  return {
    status: "available",
    freshness: baseFreshness(),
    sensitivity: "public",
    source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
    data,
    omittedFields: [],
    maxItems: 200,
    maxBytes: 32_768,
    orgId: ORG_ID,
    ...overrides,
  };
}

function dispatchSection(
  data: Record<string, unknown>,
  overrides: Partial<AthenaProviderSection> = {}
): AthenaProviderSection {
  return {
    status: "available",
    freshness: baseFreshness(),
    sensitivity: "internal",
    source: { providerId: "tradeos.athena.context.dispatch", providerVersion: "1.0.0" },
    data,
    omittedFields: [],
    maxItems: 25,
    maxBytes: 65_536,
    orgId: ORG_ID,
    ...overrides,
  };
}

function mobileSection(
  data: Record<string, unknown>,
  overrides: Partial<AthenaProviderSection> = {}
): AthenaProviderSection {
  return {
    status: "available",
    freshness: baseFreshness(),
    sensitivity: "internal",
    source: { providerId: "tradeos.athena.context.mobile", providerVersion: "1.0.0" },
    data,
    omittedFields: [],
    maxItems: 1,
    maxBytes: 16_384,
    orgId: ORG_ID,
    ...overrides,
  };
}

/** A dispatch job, as the dispatch provider returns it. */
function dispatchJob(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobId: "job-1042",
    jobNumber: "1042",
    title: "Roof repair",
    status: "scheduled",
    priority: "normal",
    scheduledStart: "2026-12-15T09:00:00.000Z",
    scheduledEnd: null,
    projectName: "Condo Two",
    ...overrides,
  };
}

function orgMaterial(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    materialId: "material-copper-pipe",
    name: "Copper Pipe",
    unitOfMeasure: "ft",
    unitCost: 8.25,
    // A documented org row: recorded source + review pass, with a date.
    provenanceStatus: "documented",
    lastPriceUpdate: "2026-11-20T00:00:00.000Z",
    ...overrides,
  };
}

/** A KE reference row, as the Knowledge Runtime returns it. */
function referenceResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "b8feee9c-947e-44ba-821c-a4b796b6d49c",
    type: "costItem",
    name: "3-5/8 Inch 20 Gauge Steel Stud Install",
    category: "Framing",
    trade: null,
    unitOfMeasure: "LF",
    description: "Standard interior partition stud",
    confidence: 10,
    matchedKeywords: ["steel", "stud"],
    rationale: "name match",
    metadata: {
      source: "knowledge-engine",
      laborCost: 1.05,
      materialCost: 0.88,
      equipmentCost: 0.05,
      totalUnitCost: 1.98,
      provenanceStatus: "unverified-legacy",
    },
    provenanceStatus: "unverified-legacy",
    ...overrides,
  };
}

/** A pre-dedup competing reference row, as it rides on a costbook section. */
function competingReferenceRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    materialId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
    name: "Copper Pipe",
    unitOfMeasure: "ft",
    referenceUnitCost: 9.5,
    source: "knowledge-reference",
    orgId: null,
    provenanceStatus: "unverified-legacy",
    ...overrides,
  };
}

function build(
  sections: Partial<Record<string, AthenaProviderSection>>,
  options: Omit<Parameters<typeof buildClaims>[0], "sections" | "orgId" | "now"> = {}
): AthenaClaim[] {
  return buildClaims({ sections, orgId: ORG_ID, now: NOW, ...options });
}

describe("AIE-003 Slice 1 — buildClaims", () => {
  it("returns a verified-capable claim for a documented org Costbook row", () => {
    const claims = build({
      costbook: costbookSection({ materials: [orgMaterial()] }),
    });

    expect(claims).toHaveLength(1);
    const [claim] = claims;
    expect(claim.kind).toBe("amount");
    expect(claim.field).toBe("unitCost");
    expect(claim.value).toBe("Copper Pipe — $8.25 per ft");
    expect(claim.state).toBe("verified");
    expect(claim.evidence).toHaveLength(1);
    expect(claim.evidence[0]).toMatchObject({
      kind: "org-record",
      providerId: "tradeos.athena.context.costbook",
      sourceId: "material-copper-pipe",
      provenanceStatus: "documented",
      orgId: ORG_ID,
      asOfDate: "2026-11-20T00:00:00.000Z",
    });
  });

  it("caps a KE reference row at unverified and carries the section TTL on its evidence", () => {
    const claims = build({
      knowledgeEngine: knowledgeSection({
        stats: { assembliesCount: 289, costItemsCount: 1795, tradesCount: 1, schemaCount: 0, indexedKeywordCount: 0, sourceFileCount: 0, loadWarnings: [], sources: { exportsDir: "", knowledgeDir: "", schemasDir: "" } },
        trades: [],
        results: [referenceResult()],
      }),
    });

    expect(claims).toHaveLength(1);
    const [claim] = claims;
    expect(claim.kind).toBe("amount");
    expect(claim.field).toBe("unitCost");
    expect(claim.value).toBe("3-5/8 Inch 20 Gauge Steel Stud Install — $1.98 per LF");
    expect(claim.state).toBe("unverified");
    expect(claim.evidence).toHaveLength(1);
    expect(claim.evidence[0]).toMatchObject({
      kind: "knowledge-reference",
      providerId: "tradeos.athena.context.knowledge-engine",
      sourceId: "knowledge:b8feee9c-947e-44ba-821c-a4b796b6d49c",
      provenanceStatus: "unverified-legacy",
      orgId: null,
      // §3.1 / §4.2: the section's ttlMs / expiresAt ride on the evidence so
      // the Slice 4 response-time freshness re-check has its inputs.
      ttlMs: TTL_MS,
      expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(),
    });
    expect(claim.evidence[0].asOfDate).toBeUndefined();
  });

  it("returns zero claims from denied, degraded, omitted, foreign-tenant, and unstamped sections", () => {
    // Each status is its own build: the record holds one section per key,
    // so a denied costbook section and an omitted costbook section cannot
    // share one input.
    expect(build({ costbook: costbookSection({ materials: [orgMaterial()] }, { status: "denied" }) })).toEqual([]);
    expect(build({ knowledgeEngine: knowledgeSection({ results: [referenceResult()] }, { status: "degraded" }) })).toEqual([]);
    expect(build({ costbook: costbookSection({ materials: [orgMaterial()] }, { status: "omitted" }) })).toEqual([]);
    expect(build({ costbook: costbookSection({ materials: [orgMaterial()] }, { status: "unavailable" }) })).toEqual([]);
    expect(build({ costbook: costbookSection({ materials: [orgMaterial()] }, { orgId: FOREIGN_ORG_ID }) })).toEqual([]);
    expect(build({ costbook: costbookSection({ materials: [orgMaterial()] }, { orgId: undefined }) })).toEqual([]);
  });

  it("returns identical claim ids for the same fact built twice (deterministic ids)", () => {
    const sections = {
      costbook: costbookSection({ materials: [orgMaterial()] }),
      knowledgeEngine: knowledgeSection({ results: [referenceResult()] }),
    };
    const first = build(sections);
    const second = build(sections);

    expect(first).toEqual(second);
    expect(first.map((claim) => claim.id)).toHaveLength(new Set(first.map((claim) => claim.id)).size);
  });

  it("two different materials sharing kind + field produce two claims and no conflict", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [
          orgMaterial(),
          orgMaterial({ materialId: "material-pvc-pipe", name: "PVC Pipe", unitCost: 2.1 }),
        ],
      }),
    });

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.state !== "conflicting")).toBe(true);
    expect(claims.map((claim) => claim.value).sort()).toEqual([
      "Copper Pipe — $8.25 per ft",
      "PVC Pipe — $2.10 per ft",
    ]);
  });

  it("the same material as an org row and a pre-dedup competing reference row with different prices produces a conflicting claim", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [orgMaterial()],
        competingEvidence: [competingReferenceRow()],
      }),
    });

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.state === "conflicting")).toBe(true);
    expect(claims.map((claim) => claim.value).sort()).toEqual([
      "Copper Pipe — $8.25 per ft",
      "Copper Pipe — $9.50 per ft",
    ]);
    // The conflict is visible, not silently resolved by sort order — and
    // neither value is assertable: both claims are conflicting.
    expect(claims.find((claim) => claim.value.includes("$8.25"))?.evidence[0].kind).toBe("org-record");
    expect(claims.find((claim) => claim.value.includes("$9.50"))?.evidence[0].kind).toBe("knowledge-reference");
  });

  it("an agreeing competing row adds no claim and never demotes the org claim", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [orgMaterial()],
        competingEvidence: [competingReferenceRow({ referenceUnitCost: 8.25 })],
      }),
    });

    expect(claims).toHaveLength(1);
    expect(claims[0].state).toBe("verified");
    expect(claims[0].value).toBe("Copper Pipe — $8.25 per ft");
  });

  it("same-name materials with different units are different subjects and never conflict", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [
          orgMaterial(),
          orgMaterial({ materialId: "material-copper-pipe-ea", unitOfMeasure: "ea", unitCost: 3.5 }),
        ],
      }),
    });

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.state !== "conflicting")).toBe(true);
  });

  it("same-name materials with equivalent units (ft vs feet) are the same subject and do conflict", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [orgMaterial()],
        competingEvidence: [competingReferenceRow({ unitOfMeasure: "feet", referenceUnitCost: 9.5 })],
      }),
    });

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.state === "conflicting")).toBe(true);
  });

  it("a measurement the contractor stated in their message produces a user-supplied claim capped at unverified", () => {
    const facts = extractUserSuppliedFacts("The room is 12 ft wide and the ceiling is 9 ft high.", "req-user-fact-1");
    expect(facts).toHaveLength(2);

    const claims = build({}, { userFacts: facts });

    expect(claims).toHaveLength(2);
    for (const claim of claims) {
      expect(claim.kind).toBe("measurement");
      expect(claim.state).toBe("unverified");
      expect(claim.evidence[0].kind).toBe("user-supplied");
      expect(claim.evidence[0].sourceId).toBe("request:req-user-fact-1");
      expect(claim.evidence[0].orgId).toBe(ORG_ID);
    }
    expect(claims.map((claim) => claim.value).sort()).toEqual(["12 ft", "9 ft"]);
  });

  it("a price the contractor stated in their message never becomes a user-supplied claim", () => {
    const facts = extractUserSuppliedFacts("The customer already paid $2,100 and wants it done by Friday.", "req-user-fact-2");
    expect(facts).toEqual([]);

    const claims = build({}, { userFacts: facts });
    expect(claims).toEqual([]);
  });

  it("a date the contractor stated in their message produces a user-supplied date claim capped at unverified", () => {
    const facts = extractUserSuppliedFacts(
      "We start on 2026-12-15 and the inspection is 12/18/2026. The permit was issued December 1, 2026. The crew arrives 2026-12-20T09:00:00.000Z.",
      "req-user-fact-3"
    );
    expect(facts).toHaveLength(4);

    const claims = build({}, { userFacts: facts });

    expect(claims).toHaveLength(4);
    for (const claim of claims) {
      expect(claim.kind).toBe("date");
      expect(claim.field).toBe("date");
      expect(claim.state).toBe("unverified");
      expect(claim.evidence[0].kind).toBe("user-supplied");
      expect(claim.evidence[0].sourceId).toBe("request:req-user-fact-3");
    }
    // Every form canonicalizes to the ISO date.
    expect(claims.map((claim) => claim.value).sort()).toEqual(["2026-12-01", "2026-12-15", "2026-12-18", "2026-12-20"]);
  });

  it("an invalid or dateless date in the contractor's message produces no user-supplied claim", () => {
    const facts = extractUserSuppliedFacts(
      "Meet on 2026-02-30 or 13/40/2026, or just Dec 15 with no year.",
      "req-user-fact-4"
    );
    expect(facts).toEqual([]);
  });

  it("a dispatch job's scheduled start produces a date claim — the renderer shows the date, so the gate must be able to check it", () => {
    const claims = build({ dispatch: dispatchSection({ jobs: [dispatchJob()] }) });

    expect(claims).toHaveLength(1);
    const [claim] = claims;
    expect(claim.kind).toBe("date");
    expect(claim.field).toBe("scheduledStart");
    expect(claim.value).toBe("1042 Roof repair — 2026-12-15");
    expect(claim.evidence[0]).toMatchObject({
      kind: "org-record",
      providerId: "tradeos.athena.context.dispatch",
      sourceId: "job-1042",
    });
    // DES-4 leg-2: the job is the tenant's own record, so the date
    // is verified-by-record — summarizing the selected job back to
    // its owner must not read as unverified reference data. The job
    // number and title ride as subject aliases.
    expect(claim.state).toBe("verified");
    expect(claim.reason).toBeUndefined();
    expect(claim.subjectAliases).toEqual(["1042", "Roof repair"]);
    expect(claim.evidence[0]).toMatchObject({
      provenanceStatus: "documented",
      orgId: ORG_ID,
    });
  });

  it("a mobile field job's scheduled start produces the same date claim as the dispatch section", () => {
    const claims = build({
      mobile: mobileSection({
        job: {
          jobId: "job-1042",
          jobNumber: "1042",
          title: "Roof repair",
          status: "scheduled",
          schedule: { scheduledStart: "2026-12-15T09:00:00.000Z", scheduledEnd: null },
        },
      }),
    });

    expect(claims).toHaveLength(1);
    expect(claims[0].kind).toBe("date");
    expect(claims[0].field).toBe("scheduledStart");
    expect(claims[0].value).toBe("1042 Roof repair — 2026-12-15");
    expect(claims[0].evidence[0].providerId).toBe("tradeos.athena.context.mobile");
    expect(claims[0].state).toBe("verified");
  });

  it("a dispatch job with no scheduled start, or an unparsable one, yields no date claim", () => {
    expect(build({ dispatch: dispatchSection({ jobs: [dispatchJob({ scheduledStart: null })] }) })).toEqual([]);
    expect(build({ dispatch: dispatchSection({ jobs: [dispatchJob({ scheduledStart: "next Tuesday" })] }) })).toEqual([]);
  });

  it("two dispatch jobs starting on different dates are different subjects and never conflict", () => {
    const claims = build({
      dispatch: dispatchSection({
        jobs: [dispatchJob(), dispatchJob({ jobId: "job-1043", jobNumber: "1043", title: "Gutter install", scheduledStart: "2026-12-16T09:00:00.000Z" })],
      }),
    });

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.state === "verified")).toBe(true);
  });

  it("a competing row with no org counterpart authorizes no claim — hidden data never asserts", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [],
        competingEvidence: [competingReferenceRow()],
      }),
    });

    expect(claims).toEqual([]);
  });

  it("a placeholder price caps at unverified", () => {
    const claims = build({
      costbook: costbookSection({ materials: [orgMaterial({ provenanceStatus: "placeholder" })] }),
    });

    expect(claims).toHaveLength(1);
    expect(claims[0].state).toBe("unverified");
  });

  it("an org row with no provenance caps at unverified — a missing field never reads as documented", () => {
    const { provenanceStatus: _dropped, ...rowWithoutProvenance } = orgMaterial();
    const claims = build({
      costbook: costbookSection({ materials: [rowWithoutProvenance] }),
    });

    expect(claims).toHaveLength(1);
    expect(claims[0].state).toBe("unverified");
    expect(claims[0].evidence[0].provenanceStatus).toBe("unverified-legacy");
  });

  it("a documented amount with no asOfDate caps at unverified — a date you cannot show is a date you cannot trust", () => {
    const claims = build({
      costbook: costbookSection({ materials: [orgMaterial({ lastPriceUpdate: null })] }),
    });

    expect(claims).toHaveLength(1);
    expect(claims[0].state).toBe("unverified");
  });

  it("a documented claim whose evidence expired goes stale, while an undocumented one stays unverified", () => {
    const expiredFreshness = baseFreshness({ expiresAt: new Date(NOW.getTime() - 1_000).toISOString() });

    const stale = build({
      costbook: costbookSection({ materials: [orgMaterial()] }, { freshness: expiredFreshness }),
    });
    expect(stale).toHaveLength(1);
    expect(stale[0].state).toBe("stale");

    const staysUnverified = build({
      costbook: costbookSection(
        { materials: [orgMaterial({ provenanceStatus: "unverified-legacy" })] },
        { freshness: expiredFreshness }
      ),
    });
    expect(staysUnverified).toHaveLength(1);
    expect(staysUnverified[0].state).toBe("unverified");
  });

  it("a KE row with no price produces no amount claim", () => {
    const claims = build({
      knowledgeEngine: knowledgeSection({
        results: [referenceResult({ metadata: { source: "knowledge-engine", provenanceStatus: "unverified-legacy" } })],
      }),
    });

    expect(claims).toEqual([]);
  });

  it("an org row and a KE reference row for the same material with different prices conflict across sections", () => {
    const claims = build({
      costbook: costbookSection({
        materials: [
          orgMaterial({
            materialId: "material-steel-stud",
            name: "3-5/8 Inch 20 Gauge Steel Stud Install",
            unitOfMeasure: "LF",
            unitCost: 2.5,
          }),
        ],
      }),
      knowledgeEngine: knowledgeSection({ results: [referenceResult()] }),
    });

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.state === "conflicting")).toBe(true);
  });

  describe("budget exclusion — one budget decision, made once (§3.1)", () => {
    function budgetContext(): AthenaAIContext {
      const huge = costbookSection({
        materials: [{ materialId: "material-huge", name: "X".repeat(100_000), unitOfMeasure: "ft", unitCost: 1 }],
      });
      const small = knowledgeSection({ results: [referenceResult()] });
      return {
        version: "1.0.0",
        request: { requestId: "req-budget-1", traceId: "trace-budget-1", executionId: "exec-budget-1", requestSource: "http", receivedAt: NOW_ISO },
        organization: { orgId: ORG_ID },
        user: { userId: "user-1", role: "owner" },
        permissions: { role: "owner", permissions: [] },
        selectedScope: {},
        budget: { maxBytes: 131_072, maxEstimatedTokens: 32_768, maxProviderCount: 4 },
        telemetry: { traceId: "trace-budget-1", executionId: "exec-budget-1" },
        costbook: huge,
        knowledgeEngine: small,
      };
    }

    it("a section withheld by the renderer budget yields no claims in the attached claim set", () => {
      const context = budgetContext();
      const { admitted } = selectBudgetAdmittedSections(context);

      // The oversized costbook section is withheld (aggregate byte budget);
      // the small knowledge section is admitted.
      expect(admitted.map((entry) => entry.key)).toEqual(["knowledgeEngine"]);

      const admittedSections = Object.fromEntries(admitted.map((entry) => [entry.key, entry.section]));
      const claims = build(admittedSections);
      expect(claims).toHaveLength(1);
      expect(claims[0].value).toContain("Steel Stud Install");
    });

    it("a budget-withheld section's competing rows contribute no claims either", () => {
      const context = budgetContext();
      const withheld = context.costbook;
      expect(withheld).toBeDefined();
      if (!withheld) throw new Error("expected a costbook section");
      withheld.data = {
        ...(withheld.data as Record<string, unknown>),
        competingEvidence: [competingReferenceRow()],
      };

      const { admitted } = selectBudgetAdmittedSections(context);
      expect(admitted.map((entry) => entry.key)).toEqual(["knowledgeEngine"]);
      const admittedSections = Object.fromEntries(admitted.map((entry) => [entry.key, entry.section]));
      const claims = build(admittedSections);
      expect(claims.every((claim) => !claim.value.includes("Copper Pipe"))).toBe(true);
    });
  });

  describe("D1 price-staleness thresholds (founder decision 2026-12-02)", () => {
    // D1: 90 days for supplier-influenced materials, 12 months for labor
    // rates. A price is a labor rate when its unit is time-based (hr/day,
    // after the claim builder's unit normalization); anything else is a
    // material price. Provenance still wins over expiry (§4.1): an
    // undocumented claim never goes stale, however old it is.
    it("a documented material price older than 90 days goes stale", () => {
      const claims = build({
        costbook: costbookSection({
          materials: [orgMaterial({ lastPriceUpdate: "2026-08-20T00:00:00.000Z" })],
        }),
      });
      expect(claims).toHaveLength(1);
      expect(claims[0].state).toBe("stale");
    });

    it("a documented material price within 90 days stays verified", () => {
      const claims = build({
        costbook: costbookSection({
          materials: [orgMaterial({ lastPriceUpdate: "2026-09-13T00:00:00.000Z" })],
        }),
      });
      expect(claims).toHaveLength(1);
      expect(claims[0].state).toBe("verified");
    });

    it("a documented labor rate older than 12 months goes stale", () => {
      const claims = build({
        costbook: costbookSection({
          materials: [
            orgMaterial({
              materialId: "labor-journeyman-carpenter",
              name: "Journeyman Carpenter",
              unitOfMeasure: "hr",
              unitCost: 65,
              lastPriceUpdate: "2025-11-01T00:00:00.000Z",
            }),
          ],
        }),
      });
      expect(claims).toHaveLength(1);
      expect(claims[0].state).toBe("stale");
    });

    it("a documented labor rate within 12 months stays verified — including at 100 days, stale as a material", () => {
      const claims = build({
        costbook: costbookSection({
          materials: [
            orgMaterial({
              materialId: "labor-journeyman-carpenter",
              name: "Journeyman Carpenter",
              unitOfMeasure: "hr",
              unitCost: 65,
              lastPriceUpdate: "2026-08-24T00:00:00.000Z",
            }),
          ],
        }),
      });
      expect(claims).toHaveLength(1);
      expect(claims[0].state).toBe("verified");
    });

    it("an undocumented price never goes stale, however old — provenance wins over expiry", () => {
      const claims = build({
        costbook: costbookSection({
          materials: [
            orgMaterial({
              provenanceStatus: "unverified-legacy",
              lastPriceUpdate: "2025-01-01T00:00:00.000Z",
            }),
          ],
        }),
      });
      expect(claims).toHaveLength(1);
      expect(claims[0].state).toBe("unverified");
    });
  });

  describe("real provider-to-builder path", () => {
    function workspaceStub(orgId: string) {
      return {
        organizationId: orgId,
        initialized: true,
        status: "active" as const,
        permissions: { canRead: true, canWrite: true, canManage: false },
        counts: { categories: 1, costItems: 5, laborRates: 0, materials: 5, equipment: 0, assemblies: 0 },
        areas: [],
      };
    }

    function orgPage(orgId: string): CostbookService["listMaterialsPage"] {
      return (async (_org: string, _query: unknown) => ({
        items: [
          { id: "material-1", organizationId: orgId, sku: null, name: "Copper Pipe", unitOfMeasure: "ft", unitCost: 8.25, wasteFactorPct: 0, supplierId: null, supplierName: null, omniclass23: null, unspsc: null, lastPriceUpdate: null, isActive: true, createdAt: "2026-08-14T00:00:00.000Z", updatedAt: "2026-08-14T00:00:00.000Z" },
          { id: "material-2", organizationId: orgId, sku: null, name: "PVC Pipe", unitOfMeasure: "ft", unitCost: 2.1, wasteFactorPct: 0, supplierId: null, supplierName: null, omniclass23: null, unspsc: null, lastPriceUpdate: null, isActive: true, createdAt: "2026-08-14T00:00:00.000Z", updatedAt: "2026-08-14T00:00:00.000Z" },
          { id: "material-3", organizationId: orgId, sku: null, name: "Drywall Sheet", unitOfMeasure: "ea", unitCost: 14.0, wasteFactorPct: 0, supplierId: null, supplierName: null, omniclass23: null, unspsc: null, lastPriceUpdate: null, isActive: true, createdAt: "2026-08-14T00:00:00.000Z", updatedAt: "2026-08-14T00:00:00.000Z" },
          { id: "material-4", organizationId: orgId, sku: null, name: "2x4 Lumber", unitOfMeasure: "ea", unitCost: 4.75, wasteFactorPct: 0, supplierId: null, supplierName: null, omniclass23: null, unspsc: null, lastPriceUpdate: null, isActive: true, createdAt: "2026-08-14T00:00:00.000Z", updatedAt: "2026-08-14T00:00:00.000Z" },
          {
            id: "material-5",
            organizationId: orgId,
            sku: null,
            name: "3-5/8 Inch 20 Gauge Steel Stud Install",
            unitOfMeasure: "LF",
            unitCost: 2.5,
            wasteFactorPct: 0,
            supplierId: null,
            supplierName: null,
            omniclass23: null,
            unspsc: null,
            lastPriceUpdate: null,
            isActive: true,
            createdAt: "2026-08-14T00:00:00.000Z",
            updatedAt: "2026-08-14T00:00:00.000Z",
          },
        ],
        total: 5,
        nextCursor: null,
      })) as never;
    }

    it("the real costbook provider hands the builder a full org page plus the competing reference price", async () => {
      // Sanity: the vendored corpus really does carry the competing price
      // for this material — the test must not pass on an empty reference set.
      const referenceRows = searchReferenceCostItems("steel stud install", 50);
      expect(referenceRows.some((row) => row.name === "3-5/8 Inch 20 Gauge Steel Stud Install")).toBe(true);

      const costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = {
        async getWorkspace(auth) {
          return workspaceStub(auth.orgId);
        },
        async listMaterials() {
          throw new Error("listMaterials must not be called when a query is present");
        },
        listMaterialsPage: orgPage(ORG_ID),
      };

      const registry = createAthenaContextRegistry();
      registry.register(createCostbookProvider({}, costbookService));
      const assembled = await assembleAthenaContext(registry, {
        orgId: ORG_ID,
        actor: { userId: "user-1", role: "owner" },
        permissions: ["costbook.read"],
        selectedScope: {},
        featureFlags: [],
        requestedIntents: ["costbook_lookup"],
        explicitSections: [],
        query: "What is the price of a 3-5/8 inch 20 gauge steel stud install?",
      });

      const section = assembled.sections.costbook;
      expect(section?.status).toBe("available");
      expect(section?.orgId).toBe(ORG_ID);
      const materials = (section?.data as { materials?: unknown[] }).materials ?? [];
      expect(materials).toHaveLength(5);
      const competing = (section?.data as { competingEvidence?: Array<{ name?: string; referenceUnitCost?: number }> }).competingEvidence ?? [];
      expect(competing.some((row) => row.name === "3-5/8 Inch 20 Gauge Steel Stud Install")).toBe(true);

      const claims = build(assembled.sections);
      const studClaims = claims.filter((claim) => claim.value.includes("Steel Stud Install"));
      expect(studClaims).toHaveLength(2);
      expect(studClaims.every((claim) => claim.state === "conflicting")).toBe(true);
      expect(studClaims.map((claim) => claim.value).sort()).toEqual([
        "3-5/8 Inch 20 Gauge Steel Stud Install — $1.98 per LF",
        "3-5/8 Inch 20 Gauge Steel Stud Install — $2.50 per LF",
      ]);
    });

    it("the real Knowledge Engine provider's reference rows become unverified claims", async () => {
      const provider = createKnowledgeEngineProvider();
      const fetched = await provider.provide({
        orgId: ORG_ID,
        actor: { userId: "user-1", role: "owner" },
        selectedScope: {},
        deadline: new Date(Date.now() + 5_000),
        cancellationSignal: new AbortController().signal,
        query: "steel stud install",
      });

      expect(fetched.data.results?.length).toBeGreaterThan(0);
      const section = knowledgeSection(fetched.data as unknown as Record<string, unknown>);
      const claims = build({ knowledgeEngine: section });
      expect(claims.length).toBeGreaterThan(0);
      expect(claims.every((claim) => claim.state === "unverified")).toBe(true);
      expect(claims.every((claim) => claim.evidence[0].kind === "knowledge-reference")).toBe(true);
      expect(claims.every((claim) => claim.evidence[0].orgId === null)).toBe(true);
    });
  });

  // DES-4 leg-2 follow-up — scoped org records are verified-by-record.
  describe("estimates section claims (DES-4 leg-2)", () => {
    function estimatesSection(
      data: Record<string, unknown>,
      overrides: Partial<AthenaProviderSection> = {}
    ): AthenaProviderSection {
      return {
        status: "available",
        freshness: baseFreshness(),
        sensitivity: "internal",
        source: { providerId: "tradeos.athena.context.estimates", providerVersion: "1.0.0" },
        data,
        omittedFields: [],
        maxItems: 10,
        maxBytes: 65_536,
        orgId: ORG_ID,
        ...overrides,
      };
    }

    it("an estimate's rendered total and cost produce verified amount claims", () => {
      const claims = build({
        estimates: estimatesSection({
          estimates: [
            { estimateId: "est-1", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 1100, totalPrice: 1500, lineItemCount: 3 },
          ],
          total: 1,
        }),
      });

      expect(claims).toHaveLength(2);
      const total = claims.find((claim) => claim.field === "totalPrice");
      const cost = claims.find((claim) => claim.field === "subtotalCost");
      expect(total?.value).toBe("Estimate v1 — $1500.00");
      expect(cost?.value).toBe("Estimate v1 — $1100.00");
      for (const claim of claims) {
        expect(claim.kind).toBe("amount");
        expect(claim.state).toBe("verified");
        expect(claim.subjectAliases).toEqual(["estimate"]);
        expect(claim.evidence[0]).toMatchObject({
          kind: "org-record",
          providerId: "tradeos.athena.context.estimates",
          sourceId: "est-1",
          provenanceStatus: "documented",
          orgId: ORG_ID,
        });
        expect(() => assertValidAthenaClaim(claim)).not.toThrow();
      }
    });

    it("a foreign-org estimates section yields no claims — tenant boundary unchanged", () => {
      const claims = build({
        estimates: estimatesSection(
          {
            estimates: [
              { estimateId: "est-9", projectId: "proj-9", version: 1, status: "draft", subtotalCost: 10, totalPrice: 20 },
            ],
            total: 1,
          },
          { orgId: FOREIGN_ORG_ID }
        ),
      });

      expect(claims).toEqual([]);
    });

    it("two same-version estimates with different totals never falsely conflict", () => {
      const claims = build({
        estimates: estimatesSection({
          estimates: [
            { estimateId: "est-1", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 1100, totalPrice: 1500 },
            { estimateId: "est-2", projectId: "proj-1", version: 1, status: "draft", subtotalCost: 900, totalPrice: 1200 },
          ],
          total: 2,
        }),
      });

      expect(claims).toHaveLength(4);
      expect(claims.every((claim) => claim.state === "verified")).toBe(true);
    });
  });

  // AIE-020 — builder/validator compatibility (C013): every claim
  // `buildClaims` produces must pass the runtime contract validator the
  // kernel enforces before the claim set reaches the client. A builder
  // change that emits a shape the validator rejects fails here, not in
  // production.
  describe("C013 — every built claim passes the runtime contract validator", () => {
    it("org, reference, competing, and user-supplied claims all validate", () => {
      const claims = build(
        {
          costbook: costbookSection({
            materials: [orgMaterial()],
            competingEvidence: [
              { name: "Copper Pipe", unitOfMeasure: "ft", referenceUnitCost: 9.5, materialId: "knowledge:copper-ref", provenanceStatus: "unverified-legacy", orgId: null, source: "knowledge-reference" },
            ],
          }),
        },
        { userFacts: extractUserSuppliedFacts("the room is 12 ft wide", "req-1") }
      );
      expect(claims.length).toBeGreaterThanOrEqual(3);
      for (const claim of claims) {
        expect(() => assertValidAthenaClaim(claim)).not.toThrow();
      }
    });
  });
});
