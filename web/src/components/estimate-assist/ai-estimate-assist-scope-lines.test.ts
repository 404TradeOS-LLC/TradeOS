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
  const gate = component
    .split("\n")
    .find((entry) => entry.includes("const acceptedReadyToApply ="));
  assert.ok(gate, "expected an acceptedReadyToApply gate");
  assert.ok(gate.includes("suggestion.isScopeLine"), "expected scope lines in the apply gate");
  assert.ok(
    component.includes("const acceptedReady = accepted.filter((suggestion) => suggestion.isScopeLine || suggestion.selectedTarget);"),
    "expected accepted scope lines in the ready count"
  );
  assert.ok(
    component.includes("const acceptedNeedsResolution = accepted.filter((suggestion) => !suggestion.isScopeLine && !suggestion.selectedTarget);"),
    "expected scope lines excluded from the needs-resolution count"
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
