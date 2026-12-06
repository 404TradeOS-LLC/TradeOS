import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Athena Settings links to the personal memory view with dirty-state protection", async () => {
  const settings = await source("./settings-console.tsx");

  assert.match(settings, /href="\/settings\/athena\/memory"\s+prefetch=\{false\}\s+onNavigate=\{confirmSettingsNavigation\}/);
});

test("the personal memory page fetches the session's own memories without shared caching", async () => {
  const [page, api] = await Promise.all([
    source("../../app/(app)/settings/athena/memory/page.tsx"),
    source("../../lib/api.ts"),
  ]);

  assert.match(page, /await getSessionToken\(\)/);
  assert.match(page, /await getAthenaPersonalMemory\(token,/);
  assert.match(page, /No personal memories saved/);
  assert.match(page, /We couldn.t load your saved memories/);
  assert.match(page, /memory\.sourceKind/);
  assert.match(api, /"\/api\/v1\/athena\/memory\/personal", \{ token, cache: "no-store", signal \}/);
});
