import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function readSource(relative: string): Promise<string> {
  return readFile(new URL(relative, import.meta.url), "utf8");
}

// Beta fix-list item #4: scope lines (transcribed from the scope itself,
// no costbook target, no price yet) must be apply-ready once accepted —
// the review previously gated Apply on a resolved target, so a punch-list
// draft with zero resolved targets could never apply anything.
test("structured draft lines map scope-parse source to an apply-ready scope line", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes('isScopeLine: line.source === "scope-parse",'),
    "expected structuredToDraft to flag scope lines from the draft source"
  );
  assert.ok(
    component.includes("kind: line.targetKind ?? \"costItem\","),
    "expected a null scope-line targetKind to fall back to the custom-line kind"
  );
});

test("an accepted scope line counts as ready to apply without a target", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  const lines = component.split("\n");
  const gateIndex = lines.findIndex((entry) => entry.includes("const acceptedReadyToApply ="));
  assert.ok(gateIndex !== -1, "expected an acceptedReadyToApply gate");
  const gate = lines.slice(gateIndex, gateIndex + 12).join("\n");
  assert.ok(gate.includes("suggestion.isScopeLine"), "expected scope lines in the apply gate");
  assert.ok(
    gate.includes("(suggestion.unitCost ?? 0) > 0"),
    "expected priced-custom lines (reference price, no target) in the apply gate"
  );
  assert.ok(
    component.includes("suggestion.isScopeLine ||"),
    "expected accepted scope lines in the ready count"
  );
  assert.ok(
    component.includes("(!suggestion.isScopeLine && !suggestion.selectedTarget && (suggestion.unitCost ?? 0) > 0)"),
    "expected priced-custom lines in the ready count"
  );
  assert.ok(
    component.includes("const acceptedNeedsResolution = accepted.filter("),
    "expected a needs-resolution count"
  );
  assert.ok(
    component.includes("!suggestion.isScopeLine && !suggestion.selectedTarget && (suggestion.unitCost ?? 0) <= 0"),
    "expected priced-custom lines excluded from the needs-resolution count"
  );
});

test("an accepted priced-custom line shows its reference price in the card", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes("unitCost: line.unitCost,"),
    "expected the structured draft's unitCost to reach the suggestion card"
  );
  assert.ok(
    component.includes("Reference price {formatCurrency(suggestion.unitCost ?? 0)}"),
    "expected the card to show the reference price"
  );
  assert.ok(
    component.includes("applies as a priced custom line"),
    "expected the card to say the line applies as a priced custom line"
  );
});

// CodeRabbit #1371 thread 9: structuredToDraft copies unitCost for
// resolved lines too, so the "Reference price ... applies as a priced
// custom line" label misdescribed resolved cost items and assemblies
// whose price comes from the org target. The label is now restricted to
// targetless suggestions; resolved lines keep their price visible under
// a "Target price" label instead.
test("the priced-custom label applies only to targetless suggestions", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  const referenceIndex = component.indexOf(
    "Reference price {formatCurrency(suggestion.unitCost ?? 0)}"
  );
  assert.ok(referenceIndex !== -1, "expected the reference-price label");
  const enclosing = component.slice(Math.max(0, referenceIndex - 400), referenceIndex);
  assert.ok(
    enclosing.includes("suggestion.selectedTarget ? ("),
    "expected the reference-price label to sit in the no-target branch"
  );
  assert.ok(
    component.includes("Target price {formatCurrency(suggestion.unitCost ?? 0)}"),
    "expected resolved lines to keep their price visible as a target price"
  );
});

test("the in-card target search reports reference-only matches instead of an empty list", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes("targetSearchReferenceCount"),
    "expected the target search to track reference-only matches"
  );
  assert.ok(
    component.includes("install {targetSearchReferenceCount === 1 ? \"it\" : \"them\"} into your costbook"),
    "expected the search to explain that reference matches must be installed to become targets"
  );
});

test("the apply payload carries the scope line's unit for the custom-line write", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes("unitOfMeasure: suggestion.isScopeLine ? suggestion.unit : undefined,"),
    "expected the apply payload to send unitOfMeasure for scope lines"
  );
});

test("scope lines render as from-your-scope lines, not package suggestions", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes("{suggestion.isScopeLine ? ("),
    "expected a scope-line branch in the suggestion card badges"
  );
  assert.ok(component.includes("From your scope"), "expected a From your scope badge");
  assert.ok(
    component.includes("Accepted scope lines are added as custom lines (price them in the estimate builder)."),
    "expected the handoff copy to explain scope lines"
  );
  assert.ok(
    component.includes('line.targetKind === null ? "saved as a custom line from your scope"'),
    "expected the verified-lines render to handle target-less scope lines"
  );
});
