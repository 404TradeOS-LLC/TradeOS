// AIE-011 §5 — Truth Protocol document-assertion scan.
//
// A draft sentence that cites a code section or pairs rule language
// with a document-source mention must bind to an admitted document
// `fact` claim (same source subject + same phrase, exact-match-first)
// or it is an invented document assertion. Unlike invented amounts,
// it is WITHHELD — the sentence is removed from the rendered text,
// listed as unverified with a labeled reference pointer, and the
// verdict is "downgraded" in contractor-chat. It never enters the
// `invented` array that forces whole-draft refusal. In
// customer-estimate the assertion never appears without review (the
// draft refuses).
import { buildClaims } from "../modules/athena-kernel/claims";
import { verifyDraftClaims } from "../modules/athena-kernel/truthprotocol";
import type { AthenaClaim, AthenaProviderSection } from "../modules/athena-kernel/types";
import { OSHA_SCAFFOLD_PASSAGE } from "../modules/knowledge-runtime/documentFixtures";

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

/** The §5 worked-case claim, built the way the kernel builds it. */
function oshaClaims(): AthenaClaim[] {
  return buildClaims({
    sections: { knowledgeEngine: knowledgeSection({ documents: [OSHA_SCAFFOLD_PASSAGE] }) },
    orgId: ORG_ID,
    now: NOW,
  });
}

const OSHA_SENTENCE =
  "Per OSHA 1926.451(g)(1), each employee on a scaffold more than 10 feet above a lower level shall be protected from falling to that lower level.";
const PERMIT_SENTENCE = "A permit is required for roofing in Terre Haute.";
const NEC_SENTENCE = "NEC 210.52 requires a receptacle every 6 feet.";

function amountClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-copper-1050",
    kind: "amount",
    subjectId: "subject-copper-pipe",
    field: "unitCost",
    value: "Copper Pipe — $10.50 per ft",
    evidence: [
      {
        kind: "org-record",
        providerId: "tradeos.athena.context.costbook",
        providerVersion: "1.0.0",
        sourceId: "material-copper-pipe",
        fetchedAt: NOW_ISO,
        provenanceStatus: "documented",
        orgId: ORG_ID,
      },
    ],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

/** A document claim whose phrase ends in punctuation ("A permit is
 *  required."): the named-fact scan must still match the exact quote
 *  — and the claim-state decision must still apply to it. */
const PERMIT_GUIDE_PASSAGE = {
  ...OSHA_SCAFFOLD_PASSAGE,
  passageId: "10000000-0000-4000-8000-000000000031",
  revisionId: "10000000-0000-4000-8000-000000000231",
  title: "Permit Guide — A permit is required",
  bodyText: "A permit is required.",
  sourceLocator: "permit-guide",
};

function permitGuideClaims(): AthenaClaim[] {
  return buildClaims({
    sections: { knowledgeEngine: knowledgeSection({ documents: [PERMIT_GUIDE_PASSAGE] }) },
    orgId: ORG_ID,
    now: NOW,
  });
}

const PERMIT_GUIDE_SENTENCE = "Permit Guide — A permit is required.";

/** A user-supplied measurement claim, as the kernel builds one from the
 *  contractor's message ("20 feet"). Unverified, like the main
 *  truth-protocol tests build it — a user-supplied claim repeated
 *  plainly passes without a qualifier. */
function measurementClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-measurement-20ft",
    kind: "measurement",
    subjectId: "subject-measurement-20ft",
    field: "measurement",
    value: "20 ft",
    evidence: [
      {
        kind: "user-supplied",
        providerId: "tradeos.athena.kernel.request",
        providerVersion: "1.0.0",
        sourceId: "request:req-user-fact-1",
        fetchedAt: NOW_ISO,
        provenanceStatus: "unverified-legacy",
        orgId: ORG_ID,
      },
    ],
    state: "unverified",
    reason: "stated by the contractor, not independently verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

/** A reviewed-registry fact claim, as the existing truth-protocol tests build one. */
function registryFactClaim(overrides: Partial<AthenaClaim> = {}): AthenaClaim {
  return {
    id: "claim-permit-vigo",
    kind: "fact",
    subjectId: "subject-vigo-county",
    field: "permitRequired",
    value: "Vigo County, IN — a permit is required for roofing",
    evidence: [
      {
        kind: "reviewed-registry",
        providerId: "tradeos.athena.context.code-references",
        providerVersion: "1.0.0",
        sourceId: "code-ref-vigo-roofing",
        fetchedAt: NOW_ISO,
        provenanceStatus: "documented",
        orgId: null,
      },
    ],
    state: "verified",
    derivedAt: NOW_ISO,
    ...overrides,
  };
}

describe("AIE-011 document-assertion scan", () => {
  it("passes the §5 worked case: the admitted OSHA rule renders with its claim", () => {
    const claims = oshaClaims();
    expect(claims).toHaveLength(1);
    const result = verifyDraftClaims(OSHA_SENTENCE, claims, { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(OSHA_SENTENCE);
    expect(result.ledger.withheldDocuments).toBeUndefined();
  });

  it("withholds the unsupported permit sentence in contractor-chat (downgraded, not refused)", () => {
    const result = verifyDraftClaims(PERMIT_SENTENCE, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.refusalCode).toBeNull();
    expect(result.text).not.toContain("permit is required for roofing");
    expect(result.text).toContain(
      "Note: withheld as unverified — permit required (no admitted document source; see References)."
    );
    // Never in the `invented` array: the ledger records no refusal.
    expect(result.ledger.refused).toHaveLength(0);
    expect(result.ledger.withheldDocuments).toEqual([{ value: "permit required" }]);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "truth_protocol_document_withheld" })
    );
  });

  it("withholds an unsupported citation, labelled with its source", () => {
    const result = verifyDraftClaims(NEC_SENTENCE, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).not.toContain("NEC 210.52");
    expect(result.text).toContain("withheld as unverified — nec — 210.52 (no admitted document source; see References)");
    expect(result.ledger.withheldDocuments).toEqual([{ subject: "nec", value: "210.52" }]);
  });

  it("withholds a named citation followed by the preposition 'in'", () => {
    // "NEC 210.52 in kitchens" — the "in" after the named
    // citation is a preposition, not an inch unit, so the citation
    // is recognized and withheld as unsupported.
    const draft = "NEC 210.52 in kitchens applies to islands.";
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).not.toContain("NEC 210.52");
    expect(result.ledger.withheldDocuments).toEqual([{ subject: "nec", value: "210.52" }]);
  });

  it("still does not treat an uncited inch measurement as a citation", () => {
    const draft = "The clearance is 10.50 in.";
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
  });

  it("does not treat a structured allowance label as a document rule", () => {
    // "Allowance: Permit fee (maximum budget) — $500.00" pairs
    // "permit" with "maximum", but it is a reviewed amount line,
    // not a document assertion — the amount check admits it and
    // the document scan leaves it alone, in both destinations.
    const permitFee = amountClaim({
      id: "claim-permit-fee",
      subjectId: "subject-permit-fee",
      field: "unitCost",
      value: "Permit fee — $500.00",
    });
    const draft = "Allowance: Permit fee (maximum budget) — $500.00";
    const result = verifyDraftClaims(draft, [permitFee], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.ledger.withheldDocuments).toBeUndefined();
    const customer = verifyDraftClaims(draft, [permitFee], {
      destination: "customer-estimate",
      now: NOW,
    });
    expect(customer.verdict).toBe("passed");
    expect(customer.text).toBe(draft);
  });

  it("withholds a bare Allowance prefix with no amount", () => {
    // "Allowance: The building code requires a roofing permit."
    // has no amount and no admitted document claim: the prefix
    // alone must not disable the rule scan, so the unsupported
    // requirement is withheld instead of passing unchanged.
    const draft = "Allowance: The building code requires a roofing permit.";
    const result = verifyDraftClaims(draft, [], { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).not.toContain("building code requires a roofing permit");
    expect(result.ledger.withheldDocuments).toEqual([{ value: "code requires" }]);
  });

  it("withholds a sentence that adds conditions to an admitted phrase", () => {
    // The admitted Permit Guide phrase is "A permit is required."
    // (terminal period included). The draft states the phrase
    // verbatim and adds "for roofing in Terre Haute" — the phrase
    // match alone must not verify the added condition, so the
    // coverage check withholds the sentence. The condition leads
    // the sentence on purpose: a draft that runs it straight after
    // "required" never contains the phrase at all, and the sentence
    // is withheld by the document scan's phrase-miss instead — the
    // coverage check never decides, and the test would pass with
    // the coverage check removed.
    const claims = permitGuideClaims();
    const draft = "For roofing in Terre Haute, Permit Guide — a permit is required.";
    const result = verifyDraftClaims(draft, claims, { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).not.toContain("for roofing in Terre Haute");
    expect(result.ledger.withheldDocuments).toEqual([{ value: "permit required" }]);
    // The claim matched — the phrase did occur — so the
    // withholding is the coverage check's decision on the added
    // condition, not a phrase-miss.
    expect(result.ledger.asserted.map((entry) => entry.value)).toContain(
      "Permit Guide — A permit is required.",
    );
  });

  it("withholds a citation-pointer that also names an unsupported section", () => {
    // "See OSHA 1926.451(g)(1) and NEC 210.52." names the
    // admitted OSHA section and an unsupported NEC section: the
    // pointer is not exempt, and the withheld label names the
    // unsupported citation, not the admitted one.
    const draft = `${OSHA_SENTENCE} See OSHA 1926.451(g)(1) and NEC 210.52.`;
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).not.toContain("NEC 210.52");
    expect(result.ledger.withheldDocuments).toContainEqual({ subject: "nec", value: "210.52" });
  });

  it("withholds a citation-pointer that names an admitted section under a different authority", () => {
    // "See OSHA 1926.451(g)(1) and NEC 1926.451(g)(1)." — the NEC
    // citation fails the named comparison but matches the OSHA
    // subject by section number alone. A named authority must
    // match, so only the NEC citation is withheld; the OSHA-only
    // pointer stays valid.
    const draft = `${OSHA_SENTENCE} See OSHA 1926.451(g)(1) and NEC 1926.451(g)(1).`;
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).not.toContain("NEC 1926.451(g)(1)");
    expect(result.ledger.withheldDocuments).toContainEqual({
      subject: "nec",
      value: "1926.451(g)(1)",
    });
    const oshaOnly = verifyDraftClaims(`${OSHA_SENTENCE} See OSHA 1926.451(g)(1).`, oshaClaims(), {
      now: NOW,
    });
    expect(oshaOnly.verdict).toBe("passed");
    expect(oshaOnly.text).toBe(`${OSHA_SENTENCE} See OSHA 1926.451(g)(1).`);
    expect(oshaOnly.ledger.withheldDocuments).toBeUndefined();
  });

  it("evaluates a stale phrase that partly overlaps a current one", () => {
    // Admitted for one subject: "fee is waived per visit"
    // (current) and "Permit fee is waived" (stale). The line states
    // the current phrase; the stale phrase partly overlaps it and
    // must still get its own state decision instead of being
    // consumed by the current span.
    const current = registryFactClaim({
      id: "claim-fee-current",
      subjectId: "subject-acme",
      value: "Acme — fee is waived per visit",
      state: "verified",
    });
    const stale = registryFactClaim({
      id: "claim-fee-stale",
      subjectId: "subject-acme",
      value: "Acme — Permit fee is waived",
      state: "stale",
      reason: "evidence expired 2026-12-01",
      evidence: [
        {
          kind: "reviewed-registry",
          providerId: "tradeos.athena.context.code-references",
          providerVersion: "1.0.0",
          sourceId: "code-ref-acme-fee-stale",
          fetchedAt: NOW_ISO,
          provenanceStatus: "documented",
          orgId: null,
          expiresAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    });
    const result = verifyDraftClaims("Acme: Permit fee is waived per visit.", [current, stale], {
      now: NOW,
    });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("Acme: Permit fee is waived per visit.");
    expect(result.text).toContain("Acme — Permit fee is waived is stale");
  });

  it("binds a duplicate phrase to the named source instead of the first claim", () => {
    // Two approved documents state "A permit is required." under
    // different titles. The draft quotes the City Guide's passage:
    // the County claim must not consume the span and mark it
    // invented before the City claim is tried.
    const county = registryFactClaim({
      id: "claim-permit-county",
      subjectId: "subject-county-guide",
      value: "County Guide — A permit is required.",
      state: "verified",
    });
    const city = registryFactClaim({
      id: "claim-permit-city",
      subjectId: "subject-city-guide",
      value: "City Guide — A permit is required.",
      state: "verified",
    });
    const draft = "City Guide — A permit is required.";
    const result = verifyDraftClaims(draft, [county, city], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
  });

  it("refuses a stale occurrence when the same phrase is quoted from a fresh source first (CodeRabbit round 5, #1280)", () => {
    // Two approved documents state "A permit is required." — City Guide
    // fresh, County Guide stale. One line quotes the phrase from both.
    // Each occurrence binds to the source it is attributed to (nearest
    // subject, the amounts/dates rule), so the stale County occurrence
    // refuses the customer estimate whatever the claim order — the
    // first matching claim never binds an occurrence attributed to
    // another source. Before the fix the fresh City claim bound both
    // occurrences and the draft passed.
    const city = registryFactClaim({
      id: "claim-permit-city",
      subjectId: "subject-city-guide",
      value: "City Guide — A permit is required.",
      state: "verified",
    });
    const county = registryFactClaim({
      id: "claim-permit-county",
      subjectId: "subject-county-guide",
      value: "County Guide — A permit is required.",
      state: "stale",
      reason: "evidence expired 2026-12-01",
      evidence: [
        {
          kind: "reviewed-registry",
          providerId: "tradeos.athena.context.code-references",
          providerVersion: "1.0.0",
          sourceId: "code-ref-county-permit-stale",
          fetchedAt: NOW_ISO,
          provenanceStatus: "documented",
          orgId: null,
          expiresAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    });
    const draft = "City Guide — A permit is required. County Guide — A permit is required.";
    // Contractor chat downgrades on the stale occurrence, in either
    // claim order — and names it stale.
    const downgradedFirst = verifyDraftClaims(draft, [city, county], { now: NOW });
    expect(downgradedFirst.verdict).toBe("downgraded");
    expect(downgradedFirst.text).toContain("is stale");
    const downgradedSecond = verifyDraftClaims(draft, [county, city], { now: NOW });
    expect(downgradedSecond.verdict).toBe("downgraded");
    expect(downgradedSecond.text).toContain("is stale");
    // A customer-facing draft refuses on the stale occurrence, in
    // either claim order.
    expect(
      verifyDraftClaims(draft, [city, county], { now: NOW, destination: "customer-estimate" })
        .verdict
    ).toBe("refused");
    expect(
      verifyDraftClaims(draft, [county, city], { now: NOW, destination: "customer-estimate" })
        .verdict
    ).toBe("refused");
  });

  it("keeps the stale qualifier when pruning removes the sentence that carried it", () => {
    // The OSHA claim is stale at response time. A following
    // sentence ("This rule is stale, and a roofing permit is
    // required.") supplies the qualifier on the line — but that
    // sentence is itself a withheld document assertion, so pruning
    // removes it. The retained text must still label the OSHA rule
    // stale.
    const claims = oshaClaims();
    const draft = `${OSHA_SENTENCE} This rule is stale, and a roofing permit is required.`;
    const result = verifyDraftClaims(draft, claims, { now: new Date("2027-01-15T12:00:00Z") });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).not.toContain("a roofing permit is required");
    expect(result.text).toContain("is stale");
  });

  it("does not let a qualifier on the first of two stale quotes on one line suppress the second's note", () => {
    // Two stale document quotations share one retained line; only
    // the first carries a "stale" qualifier in the draft. The
    // qualifier check must read each quotation's own occurrence and
    // attribution, not the whole line — otherwise the second quote
    // renders with no stale label at all (CodeRabbit round 5, #1280
    // thread 6). The qualifier is its own sentence: a bare "stale"
    // word inside a quote sentence would be an added condition the
    // document scan withholds, not a qualifier the line already
    // carries.
    const staleEvidence = (sourceId: string): AthenaClaim["evidence"] => [
      {
        kind: "reviewed-registry",
        providerId: "tradeos.athena.context.code-references",
        providerVersion: "1.0.0",
        sourceId,
        fetchedAt: NOW_ISO,
        provenanceStatus: "documented",
        orgId: null,
        expiresAt: "2026-12-01T00:00:00.000Z",
      },
    ];
    const vigo = registryFactClaim({
      id: "claim-permit-vigo-stale",
      subjectId: "subject-vigo-county",
      value: "Vigo County, IN — a permit is required for roofing",
      state: "stale",
      reason: "evidence expired 2026-12-01",
      evidence: staleEvidence("code-ref-vigo-roofing-stale"),
    });
    const city = registryFactClaim({
      id: "claim-scaffold-city-stale",
      subjectId: "subject-city-guide",
      value: "City Guide — a scaffold must be inspected",
      state: "stale",
      reason: "evidence expired 2026-12-01",
      evidence: staleEvidence("code-ref-city-scaffold-stale"),
    });
    const draft =
      "Vigo County, IN — a permit is required for roofing. This rule is stale. City Guide — a scaffold must be inspected.";
    const result = verifyDraftClaims(draft, [vigo, city], { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("Note: City Guide — a scaffold must be inspected is stale");
    expect(result.text).not.toContain("Note: Vigo County, IN — a permit is required for roofing is stale");
  });

  it("fires with zero admitted fact claims", () => {
    const result = verifyDraftClaims("Per 1926.451, fall protection is required.", [], { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.ledger.withheldDocuments).toEqual([{ value: "1926.451" }]);
  });

  it("refuses a customer-estimate draft carrying an unsupported document assertion", () => {
    const result = verifyDraftClaims(PERMIT_SENTENCE, oshaClaims(), {
      destination: "customer-estimate",
      now: NOW,
    });
    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    expect(result.text).not.toContain("permit is required for roofing");
    expect(result.text).toContain("permit required (unverified — no admitted document source; see References)");
    expect(result.ledger.withheldDocuments).toEqual([{ value: "permit required" }]);
  });

  it("keeps a grounded sentence when its document claim goes stale at response time (downgrade, not withhold)", () => {
    const claims = oshaClaims();
    const result = verifyDraftClaims(OSHA_SENTENCE, claims, { now: new Date("2027-01-15T12:00:00Z") });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).toContain("is stale");
    expect(result.ledger.withheldDocuments).toBeUndefined();
  });

  it("does not withhold a sentence grounded by a reviewed-registry fact claim", () => {
    const result = verifyDraftClaims(
      "In Vigo County, IN, a permit is required for roofing.",
      [registryFactClaim()],
      { now: NOW }
    );
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe("In Vigo County, IN, a permit is required for roofing.");
  });

  it("passes a rule sentence with no document-source mention", () => {
    const result = verifyDraftClaims("The fence must be 6 feet high.", [], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe("The fence must be 6 feet high.");
  });

  it("does not treat a money decimal as a citation", () => {
    const result = verifyDraftClaims("Copper Pipe is $10.50 per ft.", [amountClaim()], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe("Copper Pipe is $10.50 per ft.");
  });

  it("does not treat a spaced money token as a citation", () => {
    // "$ 10.50" is the same money token with a space after the sign:
    // the citation guard must exclude the whole token span, not just
    // a "$" immediately before the digits.
    const draft = "Copper Pipe is $ 10.50 per ft.";
    const result = verifyDraftClaims(draft, [amountClaim()], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    const customer = verifyDraftClaims(draft, [amountClaim()], {
      destination: "customer-estimate",
      now: NOW,
    });
    expect(customer.verdict).toBe("passed");
    expect(customer.text).toBe(draft);
  });

  it("keeps a verified multi-sentence quotation the sentence scan splits", () => {
    // The admitted phrase spans two sentences; neither sentence alone
    // contains the whole phrase, so the sentence scan must not
    // withhold the covered quotation — while a further sentence
    // asserting something new stays withheld.
    const passage = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000032",
      revisionId: "10000000-0000-4000-8000-000000000232",
      title: "Permit Guide — A permit is required. This code requires an inspection.",
      bodyText: "A permit is required. This code requires an inspection.",
      sourceLocator: "permit-guide-2",
    };
    const claims = buildClaims({
      sections: { knowledgeEngine: knowledgeSection({ documents: [passage] }) },
      orgId: ORG_ID,
      now: NOW,
    });
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("verified");
    const draft = "Permit Guide — A permit is required. This code requires an inspection.";
    const result = verifyDraftClaims(draft, claims, { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    // The appended sentence repeats the admitted two-sentence
    // phrase verbatim and adds "for roofing in Terre Haute" — the
    // coverage check withholds it, not the document scan's
    // phrase-miss. The lowercase continuations ("this", "for")
    // keep the quotation in one sentence: the sentence scan only
    // splits before a capital, so the phrase actually occurs in
    // the sentence and the added condition is what the coverage
    // check rejects. A capital after either period would split
    // the quotation and the appended sentences would fail phrase
    // matching at the period, as before.
    const extended = verifyDraftClaims(
      `${draft} A permit is required. this code requires an inspection. for roofing in Terre Haute.`,
      claims,
      { now: NOW }
    );
    expect(extended.verdict).toBe("downgraded");
    expect(extended.text).toContain("A permit is required.");
    expect(extended.text).toContain("This code requires an inspection.");
    expect(extended.text).not.toContain("for roofing in Terre Haute");
    // The claim matched — the phrase did occur in the appended
    // sentence — so the withholding is the coverage check's
    // decision on the added condition, not a phrase-miss.
    expect(extended.ledger.asserted.map((entry) => entry.value)).toContain(
      "Permit Guide — A permit is required. This code requires an inspection.",
    );
  });

  it("does not treat a measurement decimal as a citation", () => {
    const result = verifyDraftClaims("The beam must span 10.5 feet.", [], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe("The beam must span 10.5 feet.");
  });

  it("does not treat a dotted date as a citation", () => {
    const result = verifyDraftClaims("The inspection is on 12.15.2026.", [], { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe("The inspection is on 12.15.2026.");
  });

  it("withholds only the unsupported sentence and keeps the grounded rest", () => {
    const draft = `${OSHA_SENTENCE} ${PERMIT_SENTENCE}`;
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).not.toContain("permit is required for roofing");
    expect(result.ledger.withheldDocuments).toEqual([{ value: "permit required" }]);
  });

  it("keeps the verified quote when the unsupported sentence is Markdown-emphasized", () => {
    // CodeRabbit round 5 on PR #1280: "**A roofing permit is
    // required.**" appended on the same line after the verified OSHA
    // quote is a second sentence, not part of the quote — the split
    // must recognize the boundary before Markdown emphasis, so
    // grounding keeps the quote and pruning removes only the
    // unsupported sentence. Unsupported text appended inside the
    // same sentence is still rejected (see the same-sentence test).
    const draft = `${OSHA_SENTENCE} **A roofing permit is required.**`;
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).not.toContain("roofing permit is required");
    expect(result.ledger.withheldDocuments).toHaveLength(1);
  });

  it("withholds a second sentence that names the same section but asserts a new requirement", () => {
    // The second sentence names the admitted OSHA section, but it
    // asserts a permit requirement the claim does not support — naming
    // the subject is not grounding when the sentence makes a new
    // assertion of its own.
    const draft = `${OSHA_SENTENCE} A permit is required under OSHA 1926.451(g)(1).`;
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("each employee on a scaffold more than 10 feet above a lower level");
    expect(result.text).not.toContain("A permit is required under OSHA");
    expect(result.ledger.withheldDocuments).toContainEqual({ subject: "osha", value: "1926.451(g)(1)" });
  });

  it("keeps a citation-pointer sentence that names the section without asserting a rule", () => {
    const draft = `${OSHA_SENTENCE} See OSHA 1926.451(g)(1).`;
    const result = verifyDraftClaims(draft, oshaClaims(), { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
  });

  it("passes a fresh exact quote whose phrase ends in punctuation", () => {
    const claims = permitGuideClaims();
    expect(claims).toHaveLength(1);
    expect(claims[0]?.state).toBe("verified");
    const result = verifyDraftClaims(PERMIT_GUIDE_SENTENCE, claims, { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(PERMIT_GUIDE_SENTENCE);
  });

  it("downgrades (not passes) the same quote once its claim goes stale", () => {
    const claims = permitGuideClaims();
    const result = verifyDraftClaims(PERMIT_GUIDE_SENTENCE, claims, {
      now: new Date("2027-01-15T12:00:00Z"),
    });
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("A permit is required.");
    expect(result.text).toContain("is stale");
  });

  // CodeRabbit round 5, #1280 thread 4: a measurement inside an exact
  // admitted-document quotation must not refuse the draft. The
  // measurement scan runs before the document fact matches, so without
  // the quotation-span exemption the quoted "10 feet" is recorded as
  // invented and the whole draft refuses — even though the contractor's
  // own "20 feet" has a claim and the quote is verbatim from the
  // admitted OSHA rule.
  it("does not refuse a measurement inside an exact admitted-document quotation", () => {
    const claims = [...oshaClaims(), measurementClaim()];
    const draft = `The scaffold is 20 feet tall.\n${OSHA_SENTENCE}`;
    const result = verifyDraftClaims(draft, claims, { now: NOW });
    expect(result.verdict).toBe("passed");
    expect(result.text).toBe(draft);
    expect(result.ledger.refused).toEqual([]);
  });

  it("withholds an independent invented measurement outside the quotation, keeping the quote", () => {
    const claims = [...oshaClaims(), measurementClaim()];
    const draft = `The scaffold is 15 feet tall.\n${OSHA_SENTENCE}`;
    const result = verifyDraftClaims(draft, claims, { now: NOW });
    // DES-4 leg-2 degrade: the invented measurement's sentence is
    // withheld and named; the admitted quotation is delivered.
    expect(result.verdict).toBe("downgraded");
    expect(result.text).not.toContain("The scaffold is 15 feet tall.");
    expect(result.text).toContain("withheld as unverified — 15 feet (no matching record)");
    expect(result.ledger.refused).toContainEqual({ value: "15 feet", reason: "no matching claim" });
    expect(result.ledger.refused).not.toContainEqual(
      expect.objectContaining({ value: "10 feet" })
    );
  });

  it("withholds the same quotation when it names no admitted source, keeping admitted content", () => {
    const claims = [...oshaClaims(), measurementClaim()];
    const draft =
      "The scaffold is 20 feet tall.\nEach employee on a scaffold more than 10 feet above a lower level shall be protected from falling to that lower level.";
    const result = verifyDraftClaims(draft, claims, { now: NOW });
    // The unattributed quotation is withheld; the admitted scaffold
    // measurement sentence remains, so this degrades, not refuses.
    expect(result.verdict).toBe("downgraded");
    expect(result.text).toContain("The scaffold is 20 feet tall.");
    expect(result.text).not.toContain("shall be protected");
  });

  it("refuses a customer-estimate draft quoting a stale claim whose phrase ends in punctuation", () => {
    const claims = permitGuideClaims();
    const result = verifyDraftClaims(PERMIT_GUIDE_SENTENCE, claims, {
      destination: "customer-estimate",
      now: new Date("2027-01-15T12:00:00Z"),
    });
    expect(result.verdict).toBe("refused");
    expect(result.refusalCode).toBe("truth_protocol_refusal");
    // The stale claim reaches the destination rules: the draft
    // refuses and the claim is listed as stale, not rendered as a
    // supported assertion.
    expect(result.text).toContain("is stale");
    expect(result.text).toContain("What can't go to a customer without review:");
  });

  // Codex review on PR #1388: an invented named fact skipped the
  // document scan for its whole line, so after degrade pruned the
  // invented sentence the unsupported document sentence on the same
  // line was delivered unchecked.
  it("document-checks retained sentences after an invented fact on the same line", () => {
    const claims = [
      registryFactClaim({ value: "Vigo County — a permit is required for roofing" }),
    ];
    const draft =
      "A permit is required for roofing. The building code requires sprinklers.";
    const result = verifyDraftClaims(draft, claims, { now: NOW });
    // Both sentences are unsupported: the invented fact prunes, the
    // sprinkler rule withholds, and nothing admitted remains.
    expect(result.verdict).toBe("refused");
    expect(result.text).not.toContain("sprinklers");
    expect(result.ledger.withheldDocuments).toEqual([{ value: "code requires" }]);

    // With admitted content on another line, the draft degrades and
    // the sprinkler sentence still never reaches the contractor.
    const retained = verifyDraftClaims(
      `${draft}\nVigo County — a permit is required for roofing.`,
      claims,
      { now: NOW }
    );
    expect(retained.verdict).toBe("downgraded");
    expect(retained.text).toContain("Vigo County — a permit is required for roofing.");
    expect(retained.text).not.toContain("sprinklers");
    expect(retained.ledger.withheldDocuments).toEqual([{ value: "code requires" }]);
  });

  // CodeRabbit review on PR #1388: an invented fact phrase spanning
  // two sentences withheld only the sentence it started in, so the
  // second sentence of the unattributed quotation was delivered
  // unchecked. Every sentence the phrase covers is withheld; a
  // correctly attributed multi-sentence quotation still passes.
  it("withholds every sentence covered by an invented fact phrase", () => {
    const claims = [
      registryFactClaim({ value: "Guide A — Discounts apply. Shipping is free." }),
    ];

    const unattributed = verifyDraftClaims(
      "Discounts apply. Shipping is free. Please check the measurements.",
      claims,
      { now: NOW }
    );
    expect(unattributed.verdict).toBe("downgraded");
    expect(unattributed.text).toContain("Please check the measurements.");
    expect(unattributed.text).not.toContain("Discounts apply");
    expect(unattributed.text).not.toContain("Shipping is free");
    // One invented assertion, withheld once — not one note per sentence.
    expect(unattributed.ledger.withheldAssertions).toHaveLength(1);

    // The same phrase asserted about a different guide withholds
    // both of its sentences too.
    const wrongGuide = verifyDraftClaims(
      "Guide B — Discounts apply. Shipping is free. Please check the measurements.",
      claims,
      { now: NOW }
    );
    expect(wrongGuide.verdict).toBe("downgraded");
    expect(wrongGuide.text).toContain("Please check the measurements.");
    expect(wrongGuide.text).not.toContain("Discounts apply");
    expect(wrongGuide.text).not.toContain("Shipping is free");

    // Correctly attributed, the multi-sentence quotation is
    // delivered untouched.
    const attributed = verifyDraftClaims(
      "Guide A — Discounts apply. Shipping is free.",
      claims,
      { now: NOW }
    );
    expect(attributed.verdict).toBe("passed");
    expect(attributed.text).toBe("Guide A — Discounts apply. Shipping is free.");
  });
});
