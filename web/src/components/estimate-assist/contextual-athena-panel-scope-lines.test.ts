import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * Beta fix-list item #4, follow-up #4b — the legacy `POST /ai-suggestions`
 * path now drafts scope lines (`source: "scope-parse"`, `kind: "scope"`)
 * ahead of package candidates. The contextual Athena panel is the live
 * caller of that path, so a scope line must be visible as a scope line
 * (not an assembly/cost item) and addable as a $0 custom line — the beta
 * run left every line to be hand-entered because nothing was addable.
 *
 * Source-contract test, following the other estimate-assist component
 * tests in this directory: the panel's add path is a clientFetch call
 * whose behavior is pinned here; the quantity attribution itself is
 * proven by the backend regression test
 * `app/tests/ai-estimate-assist.scope-lines.test.ts`.
 */

async function readComponentSource(): Promise<string> {
  return readFile(new URL("./contextual-athena-panel.tsx", import.meta.url), "utf8");
}

test("contextual Athena panel types scope lines distinctly from catalog suggestions", async () => {
  const component = await readComponentSource();
  assert.match(component, /kind: "assembly" \| "costItem" \| "scope"/);
  assert.match(component, /source\?: "knowledge-runtime" \| "scope-parse"/);
  assert.match(component, /reviewWarnings\?: string\[\]/);
  // The badge names the line for what it is; a scope line is neither an
  // assembly nor a cost item.
  assert.ok(component.includes('"Scope"'), "expected a Scope badge for scope lines");
});

test("contextual Athena panel adds a scope line as a $0 custom line", async () => {
  const component = await readComponentSource();
  const addIndex = component.indexOf("async function addSuggestion");
  assert.notEqual(addIndex, -1, "expected addSuggestion");
  const addBody = component.slice(addIndex, component.indexOf("async function askAthena", addIndex));
  // A scope line has no costbook target, so the target guard must not
  // block it.
  assert.ok(addBody.includes('suggestion.source === "scope-parse"'), "expected a scope-line branch in addSuggestion");
  assert.ok(!addBody.includes("if (!canApplySuggestions || !suggestion.resolution.target || addedIds.has(suggestion.id))"), "the old target-only guard must be gone");
  // Custom lines require description + unit + unit cost; scope lines
  // carry no price yet, so the unit cost is 0 and the builder prices it.
  assert.ok(addBody.includes("unitCost: 0"), "expected a $0 custom line for scope lines");
  assert.ok(addBody.includes("unitOfMeasure: suggestion.unit"), "expected the scope line's own unit on the custom line");
  assert.ok(addBody.includes("athena:suggestion-scope:"), "expected a distinct source key for scope-line adds");
  // Targeted suggestions keep the existing catalog-item add.
  assert.ok(addBody.includes("athena:suggestion:"), "expected the catalog-item source key to remain");
  // The scope-line add carries its own repricing reason (adapter 2
  // contract keeps the catalog literal for catalog adds).
  assert.ok(addBody.includes('onAdded?.("Scope line added as a custom line — add a unit price in the builder", previousTotalMinor)'), "expected a scope-line repricing reason");
  assert.ok(addBody.includes('onAdded?.("Athena suggestion added", previousTotalMinor)'), "expected the catalog repricing reason to remain");
});

test("contextual Athena panel shows Add on scope lines and renders their warnings", async () => {
  const component = await readComponentSource();
  // The Add button is offered for scope lines as well as for suggestions
  // with a resolved target — previously only the latter could be added.
  assert.ok(
    component.includes("(isScopeLine || suggestion.resolution.target)"),
    "expected the Add button to include scope lines"
  );
  // A defaulted quantity or missing price must be visible, not silent.
  assert.ok(component.includes("suggestion.reviewWarnings?.map"), "expected review warnings to render");
  assert.ok(component.includes('role="status"'), "expected warnings to be announced as status text");
});
