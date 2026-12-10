// AIE-011 — document `fact` claims from admitted passages.
//
// The claim builder reads the knowledgeEngine section's `documents`
// (full rows, as the provider returns them in-process) and builds one
// `fact` claim per quotable passage: field "rule", value
// "<source identity> — <phrase>", evidence kind "document" with the
// passage id / revision id / passage hash and a null org. The
// passage's own recheck clock — not the section's 5-minute fetch
// TTL — decides staleness. `deriveClaimState` needs no
// document-specific rule: documented + unexpired verifies, expiry
// goes stale, no recorded check stays unverified.
import { buildClaims } from "../modules/athena-kernel/claims";
import { assertValidAthenaClaim } from "../modules/athena-kernel/resultValidation";
import type { AthenaClaim, AthenaProviderSection } from "../modules/athena-kernel/types";
import {
  DOCUMENT_FIXTURE_CORPUS,
  OSHA_SCAFFOLD_PASSAGE,
} from "../modules/knowledge-runtime/documentFixtures";
import type { DocumentPassageRow } from "../modules/knowledge-runtime/documentSearch";

const ORG_ID = "org-1";
const NOW = new Date("2026-12-04T12:00:00Z");
const NOW_ISO = NOW.toISOString();

function knowledgeSection(
  data: Record<string, unknown>,
  overrides: Partial<AthenaProviderSection> = {}
): AthenaProviderSection {
  return {
    status: "available",
    freshness: {
      status: "live",
      fetchedAt: NOW_ISO,
      cacheHit: false,
      ttlMs: 300_000,
      expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
    },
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

function build(documents: unknown[]): AthenaClaim[] {
  return buildClaims({ sections: { knowledgeEngine: knowledgeSection({ documents }) }, orgId: ORG_ID, now: NOW });
}

function buildScoped(documents: unknown[], jurisdictions: string[]): AthenaClaim[] {
  return buildClaims({
    sections: { knowledgeEngine: knowledgeSection({ documents }) },
    orgId: ORG_ID,
    jurisdictions,
    now: NOW,
  });
}

function docRow(overrides: Partial<DocumentPassageRow>): DocumentPassageRow {
  return { ...OSHA_SCAFFOLD_PASSAGE, ...overrides };
}

describe("AIE-011 document fact claims", () => {
  it("builds a verified fact claim for the worked-case OSHA passage", () => {
    const claims = build([OSHA_SCAFFOLD_PASSAGE]);
    expect(claims).toHaveLength(1);
    const [claim] = claims;
    expect(claim?.kind).toBe("fact");
    expect(claim?.field).toBe("rule");
    expect(claim?.value).toBe(
      "OSHA 1926.451(g)(1) — each employee on a scaffold more than 10 feet above a lower level shall be protected from falling to that lower level"
    );
    expect(claim?.state).toBe("verified");
    expect(claim?.reason).toBeUndefined();
    const [evidence] = claim?.evidence ?? [];
    expect(evidence?.kind).toBe("document");
    expect(evidence?.sourceId).toBe(OSHA_SCAFFOLD_PASSAGE.passageId);
    expect(evidence?.sourceVersion).toBe(OSHA_SCAFFOLD_PASSAGE.revisionId);
    expect(evidence?.sourceHash).toBe(OSHA_SCAFFOLD_PASSAGE.passageSha256);
    expect(evidence?.orgId).toBeNull();
    expect(evidence?.asOfDate).toBe("2026-01-01");
    // The passage's own recheck clock: checked 2026-12-01 + 30 days
    // for a regulation — not the section's 5-minute fetch TTL.
    expect(evidence?.expiresAt).toBe("2026-12-31T00:00:00.000Z");
    expect(() => assertValidAthenaClaim(claim)).not.toThrow();
  });

  it("yields no claim for a regulation with a publisher date but no effective start", () => {
    // Design §4: a missing material effective start is research-only
    // — the passage stays searchable, but it cannot substantiate a
    // verified requirement, even with a recorded source check.
    const row = docRow({ publishedOn: "2026-01-01", effectiveFrom: null });
    expect(build([row])).toHaveLength(0);
  });

  it("keeps verification for a regulation with a known start and an open end", () => {
    const row = docRow({ effectiveFrom: "2026-01-01", effectiveTo: null });
    const claims = build([row]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("verified");
  });

  it("caps a document claim's expiry at the day after its effective interval ends", () => {
    // Checked 2026-12-01 + 30 days for a regulation would run to
    // 2026-12-31, but the rule stops applying after Dec 4 — so the
    // claim expires at the start of Dec 5, not Dec 31.
    const row = docRow({ effectiveTo: "2026-12-04" });
    const claims = build([row]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("verified");
    expect(claims[0]?.evidence[0]?.expiresAt).toBe("2026-12-05T00:00:00.000Z");
  });

  // Jurisdiction re-check (AIE-011, CodeRabbit round on PR #1280):
  // when the kernel knows the applicable jurisdictions, a passage
  // from another jurisdiction yields no fact claim — defense in
  // depth behind the provider's search filter.
  it("yields no claim for a passage outside the question's jurisdictions", () => {
    const texas = docRow({
      passageId: "10000000-0000-4000-8000-000000000041",
      jurisdictionKey: "US-TX",
    });
    const claims = buildScoped([OSHA_SCAFFOLD_PASSAGE, texas], ["US", "US-IN", "US-IN-VIGO"]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.evidence[0]?.sourceId).toBe(OSHA_SCAFFOLD_PASSAGE.passageId);
  });

  it("yields no claim for a passage with no recorded jurisdiction when scoped", () => {
    const unscoped = { ...OSHA_SCAFFOLD_PASSAGE };
    delete (unscoped as Partial<DocumentPassageRow>).jurisdictionKey;
    const claims = buildScoped([unscoped], ["US", "US-IN", "US-IN-VIGO"]);
    expect(claims).toHaveLength(0);
  });

  it("keeps unscoped builds unchanged: no jurisdictions means no jurisdiction check", () => {
    const texas = docRow({
      passageId: "10000000-0000-4000-8000-000000000041",
      jurisdictionKey: "US-TX",
    });
    expect(build([OSHA_SCAFFOLD_PASSAGE, texas])).toHaveLength(2);
  });

  it("keeps the earlier recheck deadline when the effective interval outlasts it", () => {
    const row = docRow({ effectiveTo: "2027-06-01" });
    const claims = build([row]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.evidence[0]?.expiresAt).toBe("2026-12-31T00:00:00.000Z");
  });

  it("marks a passage past its recheck window stale", () => {
    const stairway = DOCUMENT_FIXTURE_CORPUS.find(
      (row) => row.passageId === "10000000-0000-4000-8000-000000000004"
    );
    const claims = build([stairway]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("stale");
    expect(claims[0]?.reason).toBe("evidence expired 2026-10-31");
  });

  it("marks a passage with an unparseable check timestamp unverified, never documented", () => {
    // A truthy but unparseable sourceCheckedAt ("not-a-date")
    // used to pass the string guard and verify with no expiry.
    const bad = docRow({ sourceCheckedAt: "not-a-date" });
    const claims = build([bad]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("unverified");
    expect(claims[0]?.reason).toBe("no recorded source/date");
    expect(claims[0]?.evidence[0]?.provenanceStatus).toBe("unverified-legacy");
    expect(claims[0]?.evidence[0]?.expiresAt).toBeUndefined();
  });

  it("marks a passage with a future check timestamp unverified, never documented", () => {
    // A check dated after now cannot have happened yet: the
    // passage stays unverified instead of verifying with a future
    // expiry.
    const future = docRow({ sourceCheckedAt: "2026-12-10T00:00:00Z" });
    const claims = build([future]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("unverified");
    expect(claims[0]?.reason).toBe("no recorded source/date");
    expect(claims[0]?.evidence[0]?.provenanceStatus).toBe("unverified-legacy");
    expect(claims[0]?.evidence[0]?.expiresAt).toBeUndefined();
  });

  it("marks a passage with no recorded check unverified, never current", () => {
    const guide = DOCUMENT_FIXTURE_CORPUS.find(
      (row) => row.passageId === "10000000-0000-4000-8000-000000000005"
    );
    const claims = build([guide]);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("unverified");
    expect(claims[0]?.reason).toBe("no recorded source/date");
    expect(claims[0]?.evidence[0]?.provenanceStatus).toBe("unverified-legacy");
  });

  it("yields no claim for superseded, withdrawn, unapproved, future, or expired passages", () => {
    const rows = DOCUMENT_FIXTURE_CORPUS.filter((row) =>
      [
        "10000000-0000-4000-8000-000000000003", // superseded NEC 2008
        "10000000-0000-4000-8000-000000000006", // withdrawn bulletin
        "10000000-0000-4000-8000-000000000007", // pending review
        "10000000-0000-4000-8000-000000000008", // tenant-canary (pending)
        "10000000-0000-4000-8000-000000000009", // future-effective 2027 edition
        "10000000-0000-4000-8000-000000000013", // expired 2024 amendment
      ].includes(row.passageId)
    );
    expect(build(rows)).toHaveLength(0);
  });

  it("yields no claim for a passage too long to quote exactly", () => {
    const long = docRow({ bodyText: "word ".repeat(200) });
    expect(build([long])).toHaveLength(0);
  });

  it("yields no claim for a malformed source hash", () => {
    const bad = docRow({ passageSha256: "not-a-sha256" });
    expect(build([bad])).toHaveLength(0);
  });

  it("marks two authorities disagreeing on the same section + locator conflicting, with a rule reason", () => {
    const first = docRow({
      passageId: "10000000-0000-4000-8000-000000000021",
      revisionId: "10000000-0000-4000-8000-000000000221",
      passageSha256: "a".repeat(64),
      bodyText: "each employee on a scaffold more than 10 feet above a lower level shall be protected from falling",
    });
    const second = docRow({
      passageId: "10000000-0000-4000-8000-000000000022",
      revisionId: "10000000-0000-4000-8000-000000000222",
      passageSha256: "b".repeat(64),
      bodyText: "each employee on a scaffold more than 6 feet above a lower level shall be protected from falling",
    });
    const claims = build([first, second]);
    expect(claims).toHaveLength(2);
    for (const claim of claims) {
      expect(claim.state).toBe("conflicting");
      expect(claim.reason).toBe("evidence disagrees on this rule");
    }
  });

  it("does not falsely conflict two passages of one section with different locators", () => {
    const first = docRow({
      passageId: "10000000-0000-4000-8000-000000000023",
      revisionId: "10000000-0000-4000-8000-000000000223",
      passageSha256: "c".repeat(64),
      sourceLocator: "1926.451(g)(1)(i)",
      bodyText: "guardrails shall be installed along all open sides",
    });
    const second = docRow({
      passageId: "10000000-0000-4000-8000-000000000024",
      revisionId: "10000000-0000-4000-8000-000000000224",
      passageSha256: "d".repeat(64),
      sourceLocator: "1926.451(g)(1)(ii)",
      bodyText: "safety nets shall be installed below the scaffold",
    });
    const claims = build([first, second]);
    expect(claims).toHaveLength(2);
    for (const claim of claims) {
      expect(claim.state).toBe("verified");
    }
  });

  it("does not falsely conflict two passages of one revision sharing a locator with different ordinals", () => {
    // Same revision, same title, same source locator — but distinct
    // passages (different ordinals, e.g. guardrail vs safety-net
    // sub-rules under one section): they are separate rules, not
    // competing evidence about one rule.
    const first = docRow({
      passageId: "10000000-0000-4000-8000-000000000025",
      passageSha256: "e".repeat(64),
      passageOrdinal: 0,
      bodyText: "guardrails shall be installed along all open sides",
    });
    const second = docRow({
      passageId: "10000000-0000-4000-8000-000000000026",
      passageSha256: "f".repeat(64),
      passageOrdinal: 1,
      bodyText: "safety nets shall be installed below the scaffold",
    });
    const claims = build([first, second]);
    expect(claims).toHaveLength(2);
    expect(claims[0]?.subjectId).not.toBe(claims[1]?.subjectId);
    for (const claim of claims) {
      expect(claim.state).toBe("verified");
    }
  });

  it("yields no claim when the section is unavailable or foreign", () => {
    const unavailable = buildClaims({
      sections: {
        knowledgeEngine: knowledgeSection({ documents: [OSHA_SCAFFOLD_PASSAGE] }, { status: "omitted" }),
      },
      orgId: ORG_ID,
      now: NOW,
    });
    expect(unavailable).toHaveLength(0);
    const foreign = buildClaims({
      sections: {
        knowledgeEngine: knowledgeSection({ documents: [OSHA_SCAFFOLD_PASSAGE] }, { orgId: "org-2" }),
      },
      orgId: ORG_ID,
      now: NOW,
    });
    expect(foreign).toHaveLength(0);
  });
});
