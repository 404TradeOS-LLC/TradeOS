import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Scope stage fetches the saved-scope interpretation through the existing endpoint", async () => {
  const lib = await readSource("../../../../../../lib/estimate-scope-interpretation.ts");
  const builder = await readSource("./builder.tsx");

  // Client-side read of the same endpoint the assist page reads
  // server-side — no new endpoint, no POST, no draft generation.
  assert.match(lib, /import \{ clientFetch \} from "\.\/clientApi";/);
  assert.match(
    lib,
    /export async function getSavedScopeInterpretation\(estimateId: string\) \{/,
  );
  assert.match(
    lib,
    /clientFetch<\{ interpretation: SavedScopeInterpretation \}>\(\s*`\/estimates\/\$\{encodeURIComponent\(estimateId\)\}\/ai-estimator\/interpretation`,\s*\n\s*\{ cache: "no-store" \},?\s*\)/,
  );
  assert.match(lib, /return response\.interpretation;/);
  assert.doesNotMatch(lib, /method: "POST"/);
  assert.doesNotMatch(lib, /ai-estimator\/draft/);

  // The builder query mirrors the clarification query: keyed on the
  // trimmed persisted scope, disabled without saved scope, no retry.
  assert.match(
    builder,
    /import \{ getSavedScopeInterpretation, type SavedScopeInterpretation \} from "@\/lib\/estimate-scope-interpretation";/,
  );
  assert.match(
    builder,
    /const interpretationKey = \["estimate-scope-interpretation", estimateId, persistedScope\.trim\(\)\];/,
  );
  assert.match(
    builder,
    /const interpretation = useQuery\(\{\s*queryKey: interpretationKey,\s*queryFn: \(\) => getSavedScopeInterpretation\(estimateId\),\s*enabled: Boolean\(persistedScope\.trim\(\)\),\s*retry: false,\s*\}\);/,
  );
});

test("Scope stage renders the Athena understood summary alongside the clarification, and a nonblocking notice on a failed read", async () => {
  const builder = await readSource("./builder.tsx");
  const scopeStage = builder.slice(
    builder.indexOf('<div hidden={activeStage !== "scope"}'),
    builder.indexOf('<div hidden={activeStage !== "items"}'),
  );

  // Rendered only when the scope parsed, the scope is not dirty, and the
  // response's scopeOfWork matches the persisted scope — so the summary
  // never describes unsaved text or another scope's parse (CodeRabbit
  // #1203: a refetch of the unchanged key could otherwise return a
  // different saved scope's parse).
  assert.match(
    scopeStage,
    /\{interpretation\.data\?\.parsedScope && !scopeDirty && interpretation\.data\.scopeOfWork\.trim\(\) === persistedScope\.trim\(\) \? \(\s*<ScopeInterpretationSummary interpretation=\{interpretation\.data\} \/>\s*\) : null\}/,
  );
  // Alongside the F1 clarification summary, after it in the stage.
  assert.ok(scopeStage.indexOf("<ScopeClarificationSummary") < scopeStage.indexOf("<ScopeInterpretationSummary"));
  // Failure-tolerant but disclosed: a failed read shows the same
  // nonblocking notice + retry pattern as the clarification's, and
  // nothing blocks the builder. The two alerts in the Scope stage are
  // the clarification's and the interpretation's.
  assert.equal((scopeStage.match(/role="alert"/g) ?? []).length, 2);
  assert.match(scopeStage, /Athena summary could not load\./);
  assert.match(scopeStage, /interpretation\.isError && !scopeDirty/);
  assert.match(scopeStage, /onClick=\{\(\) => void interpretation\.refetch\(\)\}>Retry Athena summary<\//);
});

test("ScopeInterpretationSummary renders the Figma-style summary and nothing when there is nothing to summarize", async () => {
  const builder = await readSource("./builder.tsx");
  const summary = builder.slice(
    builder.indexOf("function ScopeInterpretationSummary"),
    builder.indexOf("function FootingAssumptionReview"),
  );

  // Same eyebrow label as the assist route's "Athena understood" box.
  assert.match(summary, /Athena understood/);
  assert.match(summary, /text-accent-foreground/);
  // One-line Figma-style summary: quantities + materials joined with " · ".
  assert.match(summary, /summaryParts\.join\(" · "\)/);
  // Quantities render from the parser's own source text ("192 sq ft"),
  // never a re-mapped unit label.
  assert.match(summary, /quantity\.sourceText\.trim\(\) \? quantity\.sourceText : `\$\{quantity\.value\} \$\{quantity\.unit\}`/);
  assert.match(summary, /Detected trade: \{detectedTrade\}/);
  assert.match(summary, /interpretation\.confidenceScore/);
  assert.match(summary, /Site constraints: \{parsed\.siteConstraints\.join\("; "\)\}/);
  assert.match(summary, /Still to confirm: \{parsed\.missingInformation\.join\("; "\)\}/);
  // Nothing to show means nothing rendered: no parsed scope, or a parse
  // carrying no quantities, materials, trade, constraints, or missing
  // information.
  assert.match(summary, /if \(parsed === null\) return null;/);
  assert.match(summary, /summaryParts\.length === 0 &&\s*!detectedTrade &&\s*parsed\.siteConstraints\.length === 0 &&\s*parsed\.missingInformation\.length === 0/);
  // Read-only display: no button, no mutation, no click handler.
  assert.doesNotMatch(summary, /<Button|onClick|useMutation/);
});

test("The interpretation never feeds suggestions or apply", async () => {
  const builder = await readSource("./builder.tsx");

  // The interpretation query result is only ever handed to the summary
  // component or its failure notice; it never reaches a suggestion or
  // apply call.
  const interpretationUses = builder.match(/interpretation\.[a-zA-Z]+/g) ?? [];
  for (const use of interpretationUses) {
    assert.ok(
      ["interpretation.data", "interpretation.parsedScope", "interpretation.detectedTrade", "interpretation.confidenceScore", "interpretation.isError", "interpretation.refetch"].includes(use),
      `unexpected interpretation use: ${use}`,
    );
  }
  assert.doesNotMatch(builder, /applyAIEstimateSuggestions|getAIEstimateSuggestions/);
});
