// Data audit Jan 1, 2027 (lane J) — natural-probe regression tests.
// 4,045 of 9,227 committed passages exceed the 500-char fact bound;
// before excerpting, the provider dropped every one of them and
// natural probes surfaced a quotable candidate 1 time in 8. These
// probes pin the fix: long public-regulation passages excerpt to an
// exact quotable subsection, city-form permit questions parse, and
// manufacturer text is never excerpted.
import { createHash } from "node:crypto";
import {
  DOCUMENT_FACT_MAX_BODY_LENGTH,
  admitAndRankDocumentPassages,
  excerptPassageForFact,
  jurisdictionKeysForLocation,
  type DocumentPassageRow,
} from "../modules/knowledge-runtime/documentSearch";
import { OSHA_SCAFFOLD_PASSAGE } from "../modules/knowledge-runtime/documentFixtures";
import {
  deriveDocumentSearchQuery,
  parseCodeReferenceQuery,
} from "../modules/athena-router/codeReferences";

const FILLER =
  "The employer shall ensure that the requirements of this section are met for every affected employee on the jobsite. " +
  "Training records shall be retained and made available to the competent person upon request at the site office. " +
  "Where this section references a table, the table values govern over any conflicting narrative summary in guidance. ";

function longPassage(over: Partial<DocumentPassageRow>): DocumentPassageRow {
  return { ...OSHA_SCAFFOLD_PASSAGE, ...over };
}

const PROBES: { name: string; query: string; row: DocumentPassageRow; expectInExcerpt: string }[] = [
  {
    name: "ladder",
    query: "ladder rung spacing portable ladders",
    row: longPassage({
      passageId: "10000000-0000-4000-8000-000000000301",
      title: "OSHA 1926.1053 — Ladders",
      sourceLocator: "1926.1053(a)",
      bodyText:
        FILLER +
        "(a)(1) Portable ladders shall have rungs spaced not more than 14 inches apart, and rung spacing shall be uniform. " +
        "(a)(2) Ladder rungs shall be shaped so that an employee's foot cannot slide off the end. " +
        FILLER,
    }),
    expectInExcerpt: "rungs spaced not more than 14 inches",
  },
  {
    name: "fall protection",
    query: "fall protection guardrail top rail height",
    row: longPassage({
      passageId: "10000000-0000-4000-8000-000000000302",
      title: "OSHA 1926.502 — Fall protection systems criteria",
      sourceLocator: "1926.502(b)",
      bodyText:
        FILLER +
        "(b)(1) Guardrail systems shall have a top rail height of 42 inches, plus or minus 3 inches, above the walking surface. " +
        "(b)(2) Midrails shall be installed at a height midway between the top rail and the walking surface. " +
        FILLER,
    }),
    expectInExcerpt: "top rail height of 42 inches",
  },
  {
    name: "silica",
    query: "silica permissible exposure limit respirable crystalline",
    row: longPassage({
      passageId: "10000000-0000-4000-8000-000000000303",
      title: "OSHA 1926.1153 — Respirable crystalline silica",
      sourceLocator: "1926.1153(c)",
      bodyText:
        FILLER +
        "(c)(1) The employer shall ensure that no employee is exposed to respirable crystalline silica at a concentration greater than the permissible exposure limit of 50 micrograms per cubic meter of air. " +
        "(c)(2) The action level is 25 micrograms per cubic meter of air averaged over an 8-hour day. " +
        FILLER,
    }),
    expectInExcerpt: "permissible exposure limit of 50 micrograms",
  },
  {
    name: "local permit",
    query: "permit required roofing Terre Haute",
    row: longPassage({
      passageId: "10000000-0000-4000-8000-000000000304",
      title: "Terre Haute City Code — Building permits",
      publisher: "City of Terre Haute",
      authorityKind: "ordinance",
      jurisdictionKey: "US-IN-TERRE-HAUTE",
      sourceLocator: "City Code 7-12",
      bodyText:
        FILLER +
        "A building permit is required for roofing work in Terre Haute, including re-roofing over an existing roof covering. " +
        "Permit applications are filed with the Department of Engineering before work begins. " +
        FILLER,
    }),
    expectInExcerpt: "permit is required for roofing work in Terre Haute",
  },
];

describe("natural probes over long passages (lane J)", () => {
  for (const probe of PROBES) {
    it(`${probe.name}: long passage excerpts to a quotable exact subsection`, () => {
      expect(probe.row.bodyText.length).toBeGreaterThan(DOCUMENT_FACT_MAX_BODY_LENGTH);
      const excerpt = excerptPassageForFact(probe.row, probe.query);
      expect(excerpt).not.toBeNull();
      const body = excerpt!.bodyText;
      expect(body.length).toBeLessThanOrEqual(DOCUMENT_FACT_MAX_BODY_LENGTH);
      expect(body).toContain(probe.expectInExcerpt);
      // Exact substring of the normalized parent body — no paraphrase.
      expect(probe.row.bodyText.replace(/\s+/g, " ").trim()).toContain(body);
      // Locator integrity: excerpt marker + hash over excerpt words.
      expect(excerpt!.sourceLocator).toBe(`${probe.row.sourceLocator} (excerpt)`);
      expect(excerpt!.passageSha256).toBe(
        createHash("sha256").update(`${excerpt!.sourceLocator}\n${body}`).digest("hex"),
      );
      expect(excerpt!.passageId).toBe(probe.row.passageId);
    });
  }

  it("short passages pass through unchanged", () => {
    expect(excerptPassageForFact(OSHA_SCAFFOLD_PASSAGE, "scaffold fall")).toBe(OSHA_SCAFFOLD_PASSAGE);
  });

  it("manufacturer guidance is never excerpted", () => {
    const row = longPassage({
      authorityKind: "manufacturer-guidance",
      bodyText: FILLER + "Install the membrane with ladder laps sealed per instructions. " + FILLER,
    });
    expect(excerptPassageForFact(row, "ladder membrane")).toBeNull();
  });

  it("no query-term match yields no excerpt", () => {
    const row = longPassage({ bodyText: FILLER.repeat(3) });
    expect(excerptPassageForFact(row, "silica exposure")).toBeNull();
  });
});

describe("city-form permit parsing (lane J)", () => {
  it("parses Terre Haute, IN as city + state", () => {
    expect(parseCodeReferenceQuery("Do I need a permit for roofing in Terre Haute, IN?")).toEqual({
      state: "IN",
      city: "Terre Haute",
    });
    expect(parseCodeReferenceQuery("Terre Haute, IN")).toEqual({ state: "IN", city: "Terre Haute" });
    expect(parseCodeReferenceQuery("What permits do I need in Terre Haute, Indiana?")).toEqual({
      state: "IN",
      city: "Terre Haute",
    });
  });

  it("county and state forms still parse", () => {
    expect(parseCodeReferenceQuery("What permits do I need for a deck in Vigo County, Indiana?")).toEqual({
      state: "IN",
      county: "Vigo",
    });
    expect(parseCodeReferenceQuery("Do I need a permit in IN?")).toEqual({ state: "IN" });
  });

  it("city jurisdiction keys admit the municipal passage only for that city", () => {
    expect(jurisdictionKeysForLocation("IN", undefined, "Terre Haute")).toEqual([
      "US",
      "US-IN",
      "US-IN-TERRE-HAUTE",
    ]);
    const permit = PROBES[3].row;
    const now = new Date("2026-12-04T00:00:00Z");
    const admitted = admitAndRankDocumentPassages(
      [permit],
      {
        query: deriveDocumentSearchQuery("Do I need a permit for roofing in Terre Haute, IN?"),
        jurisdictions: jurisdictionKeysForLocation("IN", undefined, "Terre Haute"),
      },
      now,
    );
    expect(admitted).toHaveLength(1);
    const wrongCity = admitAndRankDocumentPassages(
      [permit],
      { query: "permit roofing", jurisdictions: jurisdictionKeysForLocation("IN", undefined, "Indianapolis") },
      now,
    );
    expect(wrongCity).toHaveLength(0);
  });
});
