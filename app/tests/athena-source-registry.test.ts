// AIE-006 — Source Authority Registry (cross-source governed registry).
//
// The registry is the first source of `fact` claims and what makes a
// `verified` catalog claim achievable at service level: reviewed entries
// supply the `documented` provenance + `asOfDate` DB catalog rows do not
// carry, and D1 staleness can now fire for rows that resolve to a
// reviewed entry. Anything without a registry entry — or with only a
// `pending` entry — caps at `unverified` by design.
//
// Design: docs/athena/roadmap/aie-006-source-authority-registry-design.md.
// Failing-test-first: this suite was written before the registry module
// existed; it fails until `app/modules/athena-kernel/sourceRegistry.ts`
// and the `claims.ts` / `sendClaims.ts` wiring land.
import { assertValidAthenaClaim } from "../modules/athena-kernel/resultValidation";
import {
  buildRegistryFactClaims,
  buildRegistryFactClaimsFromToolData,
  buildSendLineClaim,
} from "../modules/athena-kernel/claims";
import {
  SOURCE_AUTHORITY_REGISTRY,
  assertValidSourceAuthorityRegistry,
  findRegistryEntryForCodeReference,
  isRegistryEntryFresh,
  revalidateBy,
  resolveCatalogRegistryEvidence,
  type SourceAuthorityEntry,
} from "../modules/athena-kernel/sourceRegistry";
import { selectRenderedCodeReferences } from "../modules/costbook/codes/registry";
import type { CodeReference } from "../modules/costbook/codes/registry";

const NOW = new Date("2026-12-05T12:00:00.000Z");
const ORG_ID = "org-1";

const VIGO_CITATION = "Vigo County UZO §16";
const VIGO_ISSUER = "Vigo County Area Planning";
const VIGO_URL = "https://www.vigocounty.in.gov/egov/docs/1088861399_472198.pdf";

/** A reviewed catalog entry for tests: the seed's ABC family is `pending`, so the verified catalog path is exercised through an injected entry — never by promoting the seed. */
function reviewedAbcEntry(overrides: Partial<SourceAuthorityEntry> = {}): SourceAuthorityEntry {
  return {
    id: "test-abc-catalog",
    family: "abc-catalog",
    title: "ABC Supply sandbox catalog (test entry)",
    authority: "ABC Supply",
    authorityUrl: "https://www.abcsupply.com/",
    status: "reviewed",
    provenanceStatus: "documented",
    reviewer: "test-reviewer",
    reviewedAt: "2026-11-08",
    asOfDate: "2026-12-01",
    revalidateAfterDays: 90,
    priceKind: "material",
    reviews: [{ reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "approved" }],
    scope: { suppliers: ["ABC Supply"], note: "Test-only ABC catalog entry." },
    ...overrides,
  };
}

describe("Source Authority Registry — seed and validation", () => {
  it("ships a valid seed", () => {
    expect(() => assertValidSourceAuthorityRegistry(SOURCE_AUTHORITY_REGISTRY)).not.toThrow();
  });

  it("seeds three reviewed code/permit entries and four pending families", () => {
    const reviewed = SOURCE_AUTHORITY_REGISTRY.filter((entry) => entry.status === "reviewed");
    const pending = SOURCE_AUTHORITY_REGISTRY.filter((entry) => entry.status === "pending");
    expect(reviewed.map((entry) => entry.id).sort()).toEqual([
      "code-permit-indiana-dhs",
      "code-permit-indot",
      "code-permit-vigo-uzo",
    ]);
    expect(pending.map((entry) => entry.family).sort()).toEqual([
      "abc-catalog",
      "bls-oews",
      "bls-ppi",
      "indot-unit-prices",
    ]);
    // Pending families carry no review pass: nothing about them is
    // documented, so nothing built on them can reach `verified`.
    for (const entry of pending) {
      expect(entry.reviews).toEqual([]);
      expect(entry.reviewedAt).toBeUndefined();
      expect(entry.reviewer).toBeUndefined();
      expect(entry.provenanceStatus).toBe("unverified-legacy");
    }
    for (const entry of reviewed) {
      expect(entry.provenanceStatus).toBe("documented");
      expect(entry.reviews.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("records the pre-registry 2026-11-08 review honestly: reviewer unrecorded, and no other entry uses that value", () => {
    const unrecorded = SOURCE_AUTHORITY_REGISTRY.filter((entry) => entry.reviewer === "unrecorded");
    expect(unrecorded.map((entry) => entry.id).sort()).toEqual([
      "code-permit-indiana-dhs",
      "code-permit-indot",
      "code-permit-vigo-uzo",
    ]);
    for (const entry of unrecorded) {
      expect(entry.reviewedAt).toBe("2026-11-08");
      expect(entry.reviews[0]).toMatchObject({ reviewer: "unrecorded", reviewedAt: "2026-11-08", decision: "approved" });
    }
  });

  it.each([
    ["duplicate ids", [{ ...reviewedAbcEntry() }, { ...reviewedAbcEntry() }]],
    ["reviewed without a reviewer", [reviewedAbcEntry({ reviewer: undefined, reviews: [{ reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "approved" }] })]],
    ["reviewed without reviewedAt", [reviewedAbcEntry({ reviewedAt: undefined })]],
    ["reviewed with no approved pass", [reviewedAbcEntry({ reviews: [{ reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "superseded" }] })]],
    ["reviewed whose summary disagrees with its latest approved pass (reviewedAt)", [reviewedAbcEntry({ reviewedAt: "2027-11-01" })]],
    ["reviewed whose summary disagrees with its latest approved pass (reviewer)", [reviewedAbcEntry({ reviewer: "someone-else" })]],
    ["pending with a review pass", [reviewedAbcEntry({ status: "pending", reviews: [{ reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "approved" }] })]],
    ["unknown family", [reviewedAbcEntry({ family: "unknown-family" as never })]],
    ["non-positive revalidation window", [reviewedAbcEntry({ revalidateAfterDays: 0 })]],
  ])("rejects a registry with %s", (_label, entries) => {
    expect(() => assertValidSourceAuthorityRegistry(entries as SourceAuthorityEntry[])).toThrow();
  });

  it("accepts a retired entry that retains its approval and retirement passes", () => {
    const retired = reviewedAbcEntry({
      status: "retired",
      provenanceStatus: "unverified-legacy",
      reviews: [
        { reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "approved" },
        { reviewer: "test-reviewer", reviewedAt: "2027-01-15", decision: "retired", note: "Superseded by the CY2026 snapshot." },
      ],
    });
    expect(() => assertValidSourceAuthorityRegistry([retired])).not.toThrow();
    // Retaining history does not make the entry resolvable: inactive
    // entries stay excluded from resolution.
    expect(
      resolveCatalogRegistryEvidence({ supplierName: "ABC Supply", asOfDate: "2026-12-01", now: NOW }, [retired])
    ).toBeNull();
  });

  it("accepts a superseded entry that retains its approval pass", () => {
    const superseded = reviewedAbcEntry({
      status: "superseded",
      provenanceStatus: "unverified-legacy",
      reviews: [
        { reviewer: "test-reviewer", reviewedAt: "2026-11-08", decision: "approved" },
        { reviewer: "test-reviewer", reviewedAt: "2027-01-15", decision: "superseded" },
      ],
    });
    expect(() => assertValidSourceAuthorityRegistry([superseded])).not.toThrow();
  });
});

describe("Source Authority Registry — code/permit lookup", () => {
  it("resolves a Vigo reference by citation + authority", () => {
    const entry = findRegistryEntryForCodeReference({ citation: VIGO_CITATION, issuer: VIGO_ISSUER });
    expect(entry?.id).toBe("code-permit-vigo-uzo");
    expect(entry?.authorityUrl).toBe("https://www.vigocounty.in.gov/egov/docs/1088861399_472198.pdf");
  });

  it("resolves the DB-seeded Indiana code citation", () => {
    const entry = findRegistryEntryForCodeReference({ citation: "675 IAC 13-2.6", issuer: "Indiana Department of Homeland Security" });
    expect(entry?.id).toBe("code-permit-indiana-dhs");
  });

  it("resolves nothing for an unknown citation, a wrong authority, or a pending family", () => {
    expect(findRegistryEntryForCodeReference({ citation: "Vigo County UZO §99", issuer: VIGO_ISSUER })).toBeNull();
    expect(findRegistryEntryForCodeReference({ citation: VIGO_CITATION, issuer: "Indiana Department of Transportation" })).toBeNull();
    expect(findRegistryEntryForCodeReference({ citation: "BLS PPI wood", issuer: "U.S. Bureau of Labor Statistics" })).toBeNull();
  });
});

describe("Source Authority Registry — freshness (D1 windows)", () => {
  it("revalidates a code/permit entry 365 days after review", () => {
    const entry = SOURCE_AUTHORITY_REGISTRY.find((candidate) => candidate.id === "code-permit-vigo-uzo");
    expect(revalidateBy(entry as SourceAuthorityEntry)).toBe("2027-11-08");
  });

  it("is fresh inside its window and stale past it", () => {
    const entry = reviewedAbcEntry();
    expect(isRegistryEntryFresh(entry, new Date("2026-12-05T00:00:00.000Z"))).toBe(true);
    // reviewedAt 2026-11-08 + 90 days = 2027-02-06: fresh on the day,
    // stale the day after.
    expect(isRegistryEntryFresh(entry, new Date("2027-02-06T00:00:00.000Z"))).toBe(true);
    expect(isRegistryEntryFresh(entry, new Date("2027-02-07T00:00:00.000Z"))).toBe(false);
  });
});

describe("Source Authority Registry — catalog resolution", () => {
  const entries = [reviewedAbcEntry(), ...SOURCE_AUTHORITY_REGISTRY];

  it("resolves nothing for an unknown supplier or a pending family", () => {
    expect(resolveCatalogRegistryEvidence({ supplierName: "Unknown Supplier", asOfDate: "2026-12-01", now: NOW }, entries)).toBeNull();
    // The seed's ABC family is pending: a real ABC row resolves to
    // nothing until a review pass promotes it — the seed alone never
    // verifies a catalog price.
    expect(
      resolveCatalogRegistryEvidence({ supplierName: "ABC Supply", asOfDate: "2026-12-01", now: NOW }, SOURCE_AUTHORITY_REGISTRY)
    ).toBeNull();
  });

  it("resolves a reviewed entry, preferring the row date over the entry date", () => {
    const resolution = resolveCatalogRegistryEvidence(
      { supplierName: "ABC Supply", asOfDate: "2026-12-01", now: NOW },
      entries
    );
    expect(resolution).toMatchObject({
      entryId: "test-abc-catalog",
      provenanceStatus: "documented",
      asOfDate: "2026-12-01",
      // End of the revalidate-by day, not midnight: the claim stays
      // fresh for the whole revalidate-by day.
      expiresAt: "2027-02-06T23:59:59.999Z",
      priceKind: "material",
    });
  });

  it("falls back to the entry date when the row carries none", () => {
    const resolution = resolveCatalogRegistryEvidence({ supplierName: "ABC Supply", asOfDate: undefined, now: NOW }, entries);
    expect(resolution?.asOfDate).toBe("2026-12-01");
  });

  it("resolves nothing when neither the row nor the entry carries a date", () => {
    const dateless = reviewedAbcEntry({ id: "test-abc-dateless", asOfDate: undefined });
    expect(
      resolveCatalogRegistryEvidence({ supplierName: "ABC Supply", asOfDate: undefined, now: NOW }, [dateless])
    ).toBeNull();
  });

  it("matches supplier spellings after normalization (ABC Supply / ABCSupply / ABC_SUPPLY)", () => {
    for (const spelling of ["ABC Supply", "ABCSupply", "ABC_SUPPLY", "abc supply"]) {
      expect(
        resolveCatalogRegistryEvidence({ supplierName: spelling, asOfDate: "2026-12-01", now: NOW }, entries)?.entryId
      ).toBe("test-abc-catalog");
    }
  });

  it("returns the attestation even when lapsed — derivation, not resolution, marks it stale", () => {
    const resolution = resolveCatalogRegistryEvidence(
      { supplierName: "ABC Supply", asOfDate: "2026-12-01", now: new Date("2027-03-01T00:00:00.000Z") },
      entries
    );
    expect(resolution?.expiresAt).toBe("2027-02-06T23:59:59.999Z");
  });
});

describe("Source Authority Registry — first fact claims", () => {
  it("builds a verified fact claim from a reviewed code/permit reference", () => {
    const claims = buildRegistryFactClaims(
      [{ citation: VIGO_CITATION, issuer: VIGO_ISSUER, sourceUrl: VIGO_URL }],
      NOW
    );
    expect(claims).toHaveLength(1);
    const [claim] = claims;
    expect(claim.kind).toBe("fact");
    expect(claim.field).toBe("sourceAuthority");
    // The value is the exact form the code-reference tool renders, so
    // Gate 2 exact-matches it when a draft repeats the citation.
    expect(claim.value).toBe(`${VIGO_CITATION} — ${VIGO_URL}`);
    expect(claim.state).toBe("verified");
    expect(claim.reason).toBeUndefined();
    expect(claim.evidence).toHaveLength(1);
    expect(claim.evidence[0]).toMatchObject({
      kind: "reviewed-registry",
      providerId: "tradeos.athena.context.code-references",
      sourceId: "registry:code-permit-vigo-uzo",
      provenanceStatus: "documented",
      asOfDate: "1996-10-21",
      expiresAt: "2027-11-08T23:59:59.999Z",
      orgId: null,
    });
    expect(() => assertValidAthenaClaim(claim)).not.toThrow();
  });

  it("builds no claim when the reference URL is not the attested authority URL", () => {
    // Same reviewed citation and issuer, but a different (allowlisted)
    // official URL: the registry attests only its authorityUrl.
    expect(
      buildRegistryFactClaims(
        [{ citation: VIGO_CITATION, issuer: VIGO_ISSUER, sourceUrl: "https://www.in.gov/dhs/boards-and-commissions/fpbsc-rules/" }],
        NOW
      )
    ).toEqual([]);
  });

  it("stays verified through the full revalidate-by day, stale the day after", () => {
    const input = [{ citation: VIGO_CITATION, issuer: VIGO_ISSUER, sourceUrl: VIGO_URL }];
    // reviewedAt 2026-11-08 + 365 days = 2027-11-08: fresh all day.
    const [onTheDay] = buildRegistryFactClaims(input, new Date("2027-11-08T12:00:00.000Z"));
    expect(onTheDay.state).toBe("verified");
    const [dayAfter] = buildRegistryFactClaims(input, new Date("2027-11-09T00:00:00.000Z"));
    expect(dayAfter.state).toBe("stale");
    expect(dayAfter.reason).toBe("evidence expired 2027-11-08");
  });

  it("builds no claim for an unreviewed citation or a pending family", () => {
    expect(
      buildRegistryFactClaims([{ citation: "Vigo County UZO §99", issuer: VIGO_ISSUER, sourceUrl: VIGO_URL }], NOW)
    ).toEqual([]);
    expect(
      buildRegistryFactClaims(
        [{ citation: "BLS PPI wood", issuer: "U.S. Bureau of Labor Statistics", sourceUrl: "https://download.bls.gov/" }],
        NOW
      )
    ).toEqual([]);
  });

  it("builds a stale fact claim when the entry lapsed before the request", () => {
    const claims = buildRegistryFactClaims(
      [{ citation: VIGO_CITATION, issuer: VIGO_ISSUER, sourceUrl: VIGO_URL }],
      new Date("2027-12-01T00:00:00.000Z")
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].state).toBe("stale");
    expect(claims[0].reason).toBe("evidence expired 2027-11-08");
  });

  it("builds the same claim id for the same fact built twice (deterministic)", () => {
    const input = [{ citation: VIGO_CITATION, issuer: VIGO_ISSUER, sourceUrl: VIGO_URL }];
    const [first] = buildRegistryFactClaims(input, NOW);
    const [second] = buildRegistryFactClaims(input, NOW);
    expect(first.id).toBe(second.id);
  });
});

describe("Source Authority Registry — tool-data fact claims", () => {
  function toolData(items: Array<Record<string, unknown>>) {
    return { status: "advisory", disclaimer: "Verify with the authority.", items, total: items.length };
  }

  function vigoItem(overrides: Record<string, unknown> = {}) {
    return {
      id: "94600003-0000-4000-8000-000000000001",
      title: "Unified Zoning Ordinance — Sign Regulation",
      issuer: VIGO_ISSUER,
      citation: VIGO_CITATION,
      state: "IN",
      county: "Vigo",
      sourceUrl: VIGO_URL,
      sourceDate: "1996-10-21",
      reviewedAt: "2026-11-08",
      topics: ["signage", "permits"],
      summary: "The county-published ordinance includes a sign-regulation section.",
      nextAction: "Confirm with Vigo County Area Planning.",
      applicability: "unverified",
      ...overrides,
    };
  }

  it("builds fact claims for the references the tool renders (local first, max 3)", () => {
    const statewide1 = vigoItem({ id: "statewide1", citation: "675 IAC 13-2.6", issuer: "Indiana Department of Homeland Security", county: null, sourceUrl: "https://www.in.gov/dhs/boards-and-commissions/fpbsc-rules/" });
    const statewide2 = vigoItem({ id: "statewide2", citation: "675 IAC 17-1.8", issuer: "Indiana Department of Homeland Security", county: null, sourceUrl: "https://www.in.gov/dhs/boards-and-commissions/fpbsc-rules/" });
    const local2 = vigoItem({ id: "local2", citation: "Vigo County UZO §5", sourceUrl: VIGO_URL });
    const local3 = vigoItem({ id: "local3", citation: "Vigo County UZO §16", sourceUrl: VIGO_URL });
    const claims = buildRegistryFactClaimsFromToolData(
      toolData([statewide1, local2, statewide2, local3]),
      NOW
    );
    // The tool renders local-county references first, then statewide,
    // at most 3 — claims cover exactly what the contractor saw.
    expect(claims).toHaveLength(3);
    expect(claims.map((claim) => claim.value.split(" — ")[0])).toEqual([
      "Vigo County UZO §5",
      "Vigo County UZO §16",
      "675 IAC 13-2.6",
    ]);
    for (const claim of claims) expect(() => assertValidAthenaClaim(claim)).not.toThrow();
  });

  it("covers only references the tool rendered when an invalid row sorts first", () => {
    // An invalid row (empty citation) sorts local-first, so the tool
    // renders it plus the next two rows — the fourth row never shows.
    // Claims select from the raw rows first and drop invalid rows
    // after, so they never cover that fourth row.
    const invalidLocal = vigoItem({ id: "invalid-local", citation: "", sourceUrl: "" });
    const local2 = vigoItem({ id: "local2", citation: "Vigo County UZO §5", sourceUrl: VIGO_URL });
    const local3 = vigoItem({ id: "local3", citation: "Vigo County UZO §16", sourceUrl: VIGO_URL });
    const statewide = vigoItem({ id: "statewide", citation: "675 IAC 13-2.6", issuer: "Indiana Department of Homeland Security", county: null, sourceUrl: "https://www.in.gov/dhs/boards-and-commissions/fpbsc-rules/" });
    const claims = buildRegistryFactClaimsFromToolData(
      toolData([invalidLocal, local2, local3, statewide]),
      NOW
    );
    expect(claims.map((claim) => claim.value.split(" — ")[0])).toEqual([
      "Vigo County UZO §5",
      "Vigo County UZO §16",
    ]);
  });

  it("builds no claims from malformed tool data, and never throws", () => {
    expect(buildRegistryFactClaimsFromToolData(null, NOW)).toEqual([]);
    expect(buildRegistryFactClaimsFromToolData({}, NOW)).toEqual([]);
    expect(buildRegistryFactClaimsFromToolData({ items: "not-an-array" }, NOW)).toEqual([]);
    expect(buildRegistryFactClaimsFromToolData({ items: [{ citation: 42 }] }, NOW)).toEqual([]);
    expect(buildRegistryFactClaimsFromToolData({ items: [{ citation: VIGO_CITATION }] }, NOW)).toEqual([]);
  });
});

describe("Source Authority Registry — send-line claims with registry attestation", () => {
  function sendLineInput(overrides: Record<string, unknown> = {}) {
    return {
      subject: "Copper Pipe",
      amount: 20,
      unit: "FT",
      field: "lineAmount",
      sourceId: "cost-item-1",
      evidenceKind: "org-record" as const,
      provenanceStatus: "documented" as const,
      asOfDate: "2026-12-01",
      orgId: ORG_ID,
      priceKind: "material" as const,
      registry: { entryId: "test-abc-catalog", asOfDate: "2026-12-01", expiresAt: "2027-02-06" },
      ...overrides,
    };
  }

  it("reaches verified when the row is documented, fresh, and the entry is in window", () => {
    const claim = buildSendLineClaim(sendLineInput(), NOW);
    expect(claim.state).toBe("verified");
    expect(claim.evidence).toHaveLength(2);
    expect(claim.evidence[0]).toMatchObject({ kind: "org-record", sourceId: "cost-item-1", provenanceStatus: "documented" });
    expect(claim.evidence[1]).toMatchObject({
      kind: "reviewed-registry",
      sourceId: "registry:test-abc-catalog",
      provenanceStatus: "documented",
      asOfDate: "2026-12-01",
      expiresAt: "2027-02-06",
    });
    expect(() => assertValidAthenaClaim(claim)).not.toThrow();
  });

  it("goes stale when the entry lapsed, even though the price is fresh", () => {
    const claim = buildSendLineClaim(
      sendLineInput({ registry: { entryId: "test-abc-catalog", asOfDate: "2026-12-01", expiresAt: "2026-12-01" } }),
      NOW
    );
    expect(claim.state).toBe("stale");
    expect(claim.reason).toBe("evidence expired 2026-12-01");
  });

  it("goes stale under D1 when the price is older than 90 days, even though the entry is in window", () => {
    // Both evidence sources carry the same freshness datum by
    // construction (the registry attestation never carries a newer
    // date than the price it vouches for — see `buildSendLineClaim`),
    // so the D1 age check sees the old price on both.
    const claim = buildSendLineClaim(
      sendLineInput({
        asOfDate: "2026-08-01",
        registry: { entryId: "test-abc-catalog", asOfDate: "2026-08-01", expiresAt: "2027-02-06" },
      }),
      NOW
    );
    expect(claim.state).toBe("stale");
    expect(claim.reason).toBe("price older than 90 days");
  });

  it("caps at unverified when no date exists anywhere", () => {
    const claim = buildSendLineClaim(
      sendLineInput({
        asOfDate: undefined,
        provenanceStatus: "unverified-legacy" as const,
        registry: undefined,
      }),
      NOW
    );
    expect(claim.state).toBe("unverified");
    expect(claim.evidence).toHaveLength(1);
  });
});

describe("selectRenderedCodeReferences", () => {
  it("orders local-county references first and caps at three", () => {
    const items = [
      { county: null, citation: "state-1" },
      { county: "Vigo", citation: "local-1" },
      { county: null, citation: "state-2" },
      { county: "Vigo", citation: "local-2" },
      { county: "Vigo", citation: "local-3" },
    ] as Array<Pick<CodeReference, "county"> & { citation: string }>;
    expect(selectRenderedCodeReferences(items).map((item) => item.citation)).toEqual([
      "local-1",
      "local-2",
      "local-3",
    ]);
  });
});
