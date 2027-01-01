import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

// Design review Dec 25, 2026: Q3 panel vs globals.css tokens / DESIGN.md.
// Graphite/copper semantic tokens only, 44px targets (matching the Q4
// panels), D2 label never clipped at 390px.
test("web-research panel is token-styled with 44px targets", async () => {
  const panel = await source("./athena-web-research-panel.tsx");
  assert.doesNotMatch(panel, /#[0-9a-fA-F]{3,8}\b/, "no hex colors; use design tokens");
  assert.doesNotMatch(panel, /size="sm"/, "sm buttons are 28px, below the 44px target");
  assert.ok((panel.match(/min-h-11/g) ?? []).length >= 7, "actions, fields, source link");
  assert.match(panel, /<SelectField/, "question type uses the SelectField primitive");
  assert.doesNotMatch(panel, /h-9 w-full rounded-md border bg-background/, "no native-select bypass");
});

test("D2 label badge wraps instead of clipping at 390px", async () => {
  const panel = await source("./athena-web-research-panel.tsx");
  assert.match(panel, /whitespace-normal/, "Badge primitive is nowrap/overflow-hidden by default");
  assert.match(panel, /Web — \{finding\.label\}/, "label still renders verbatim");
  assert.match(panel, /break-words/, "long claims/excerpts cannot overflow the card");
});

test("search suggestions render only in a scriptless sandboxed srcDoc iframe", async () => {
  const suggestions = await source("./google-search-suggestions.tsx");
  assert.match(suggestions, /srcDoc=\{html\}/);
  assert.match(suggestions, /sandbox="allow-popups allow-popups-to-escape-sandbox"/);
  assert.doesNotMatch(suggestions, /sandbox="[^"]*allow-scripts/);
  assert.doesNotMatch(suggestions, /sandbox="[^"]*allow-same-origin/);
  assert.doesNotMatch(suggestions, /dangerouslySetInnerHTML=/g);
  const panel = await source("./athena-web-research-panel.tsx");
  assert.match(panel, /<GoogleSearchSuggestions html=\{finding\.searchSuggestionsHtml\} \/>/);
  assert.doesNotMatch(panel, /dangerouslySetInnerHTML=/g);
  const workspace = await source("./athena-workspace.tsx");
  assert.match(workspace, /result\.webResearch\?\.searchSuggestionsHtml/);
  assert.doesNotMatch(workspace, /dangerouslySetInnerHTML=/g);
});
