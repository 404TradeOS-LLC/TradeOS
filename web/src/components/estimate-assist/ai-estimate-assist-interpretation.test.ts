import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function readSource(relative: string): Promise<string> {
  return readFile(new URL(relative, import.meta.url), "utf8");
}

function functionSource(source: string, signature: string): string {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `expected function ${signature}`);
  const end = source.indexOf("\n}\n", start);
  assert.notEqual(end, -1, `expected ${signature} to close`);
  return source.slice(start, end);
}

test("assist page seeds the interpretation from the saved scope instead of a null draft", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.match(component, /initialScopeInterpretation\?: SavedScopeInterpretation \| null;/);
  assert.ok(component.includes("initialScopeInterpretation,"), "expected initialScopeInterpretation destructured from props");
  assert.match(component, /import type \{ SavedScopeInterpretation \} from "@\/lib\/estimate-scope-interpretation";/);
});

test("seeded interpretation stands in for the draft before any review runs", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  const line = component
    .split("\n")
    .find((entry) => entry.includes("const interpretationDraft ="));
  assert.ok(line, "expected an interpretationDraft assignment");
  // A fresh draft wins; otherwise the seeded interpretation renders the
  // same sections. While generating, nothing is shown as interpreted.
  assert.ok(line.includes("interpretationPending ? null : (structuredDraft ?? initialScopeInterpretation ?? null)"));
});

test("Interpreted scope renders from the seeded interpretation with no draft yet", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes("{interpretationPending || interpretationDraft ? ("),
    "expected the Interpreted scope block to render from the interpretation, not only from a draft",
  );
  // The clarification box reads the same union: a seeded interpretation
  // with a footing clarification renders "Athena understood" on load.
  assert.ok(component.includes("{interpretationDraft?.clarification ? ("));
});

test("work categories come only from a real generated draft, never the interpretation", async () => {
  const component = await readSource("./ai-estimate-assist.tsx");
  assert.ok(
    component.includes("categories={draftCategories(interpretationPending ? null : structuredDraft)}"),
    "expected draftCategories to receive only a structured draft (or null while generating)",
  );
  assert.ok(!component.includes("draftCategories(interpretationDraft)"), "the interpretation carries no line items to categorize");
});

test("assist page fetches the interpretation server-side and passes it only when a scope was parsed", async () => {
  const page = await readSource("../../app/(app)/projects/[id]/estimates/[estimateId]/assist/page.tsx");
  assert.ok(page.includes("getSavedScopeInterpretation(token, estimateId).catch(() => null),"));
  assert.ok(page.includes("initialScopeInterpretation={interpretation?.parsedScope ? interpretation : null}"));
});

test("server fetch is a read-only GET that unwraps the interpretation", async () => {
  const api = await readSource("../../lib/api.ts");
  const fn = functionSource(api, "export async function getSavedScopeInterpretation(token: string, estimateId: string)");
  assert.ok(fn.includes("`/api/v1/estimates/${estimateId}/ai-estimator/interpretation`"));
  assert.ok(fn.includes("const { interpretation } = await apiFetch<{ interpretation: SavedScopeInterpretation }>("));
  assert.ok(!fn.includes("method:"), "a re-derivation read must not POST or otherwise mutate");
});

test("interpretation type carries the parsed scope and clarification as nullable", async () => {
  const lib = await readSource("../../lib/estimate-scope-interpretation.ts");
  assert.match(lib, /parsedScope: ParsedContractorScope \| null;/);
  assert.match(lib, /clarification: EstimateScopeClarification \| null;/);
  assert.match(lib, /scopeOfWork: string;/);
});
