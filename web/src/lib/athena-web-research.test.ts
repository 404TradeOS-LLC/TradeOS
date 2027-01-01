import assert from "node:assert/strict";
import test from "node:test";
import {
  parseWebResearchCapability,
  parseWebResearchFinding,
  parseWebResearchFindings,
  parseWebResearchOutcome,
  webResearchOutcomeMessage,
  WEB_RESEARCH_UNVERIFIED_LABEL,
} from "./athena-web-research.ts";

const finding = {
  id: "finding-1",
  status: "pending_confirmation",
  label: "something else",
  claim: "LP SmartSide lap siding requires a 3/16 inch gap at butt joints.",
  citations: [
    {
      sourceUrl: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbCdEf123",
      publisher: "lpcorp.com",
      title: "lpcorp.com",
      tier: 1,
      excerpt: "LP SmartSide lap siding requires a 3/16 inch gap at butt joints.",
      retrievedAt: "2026-12-25T15:00:00.000Z",
    },
  ],
  query: "lp smartside lap siding gap manufacturer installation instructions Indiana",
  questionClass: "install_spec",
  retrievedAt: "2026-12-25T15:00:00.000Z",
  expiresAt: "2027-01-24T15:00:00.000Z",
  expired: false,
};

test("finding parse re-asserts the D2 label verbatim", () => {
  const parsed = parseWebResearchFinding(finding);
  assert.equal(parsed?.label, WEB_RESEARCH_UNVERIFIED_LABEL);
  assert.equal(
    WEB_RESEARCH_UNVERIFIED_LABEL,
    "unverified — reference data, confirm before quoting",
  );
  assert.equal(parsed?.citations[0].tier, 1);
});

test("malformed findings never parse as findings", () => {
  assert.equal(parseWebResearchFinding(null), null);
  assert.equal(parseWebResearchFinding({ ...finding, citations: [] }), null);
  assert.equal(
    parseWebResearchFinding({
      ...finding,
      citations: [{ ...finding.citations[0], tier: 3 }],
    }),
    null,
  );
  assert.equal(parseWebResearchFinding({ ...finding, status: "priced" }), null);
  assert.deepEqual(parseWebResearchFindings({ findings: [finding, null, {}] }).length, 1);
  assert.deepEqual(parseWebResearchFindings(null), []);
});

test("outcome parse and refusal messages", () => {
  assert.equal(parseWebResearchOutcome({ status: "finding", finding })?.status, "finding");
  assert.equal(parseWebResearchOutcome({ status: "finding", finding: {} }), null);
  const refused = parseWebResearchOutcome({ status: "refused", reason: "org-not-opted-in" });
  assert.ok(refused);
  assert.match(webResearchOutcomeMessage(refused), /opt in/);
  const pii = parseWebResearchOutcome({
    status: "refused",
    reason: "query-empty-after-redaction",
  });
  assert.ok(pii);
  assert.match(webResearchOutcomeMessage(pii), /PII-safe/);
});

test("capability gate is dark by default", () => {
  assert.equal(parseWebResearchCapability(null), false);
  assert.equal(parseWebResearchCapability({ transport: {} }), false);
  assert.equal(
    parseWebResearchCapability({ transport: { webResearchEnabled: "true" } }),
    false,
  );
  assert.equal(
    parseWebResearchCapability({ transport: { webResearchEnabled: true } }),
    true,
  );
});

test("search suggestions parse unmodified; malformed rejects the finding", () => {
  const html = ' <div class="container"><a href="https://www.google.com/search?q=x">x</a></div> ';
  assert.equal(
    parseWebResearchFinding({ ...finding, searchSuggestionsHtml: html })?.searchSuggestionsHtml,
    html,
  );
  // Legacy rows / Google sent none: absent and null both render claim-only.
  assert.equal(parseWebResearchFinding(finding)?.searchSuggestionsHtml, null);
  assert.equal(
    parseWebResearchFinding({ ...finding, searchSuggestionsHtml: null })?.searchSuggestionsHtml,
    null,
  );
  // Present but unusable: never render the grounded claim without them.
  assert.equal(parseWebResearchFinding({ ...finding, searchSuggestionsHtml: "" }), null);
  assert.equal(parseWebResearchFinding({ ...finding, searchSuggestionsHtml: 42 }), null);
  assert.equal(
    parseWebResearchFinding({ ...finding, searchSuggestionsHtml: "x".repeat(65_537) }),
    null,
  );
});
