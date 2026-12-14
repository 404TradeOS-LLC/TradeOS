import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("crew groups panel mounts on dispatch for managers and uses the crew API", async () => {
  const panel = await readSource("./crew-groups-panel.tsx");
  const page = await readSource("../../app/(app)/dispatch/page.tsx");
  const api = await readSource("../../lib/api.ts");

  // Mounted only for dispatch managers, fed by the server-side list read.
  assert.match(page, /<CrewGroupsPanel initialGroups=\{crewGroups\}/);
  assert.match(page, /canManageCrewGroups/);
  assert.match(page, /listCrewGroups\(token\)/);
  assert.match(api, /apiFetch<CrewGroup\[\]>\("\/api\/v1\/crew-groups"/);

  // Create + assign + remove go through the authenticated client proxy;
  // the panel never fabricates members or assignments locally.
  assert.match(panel, /clientFetch<CrewGroup>\("\/crew-groups"/);
  assert.match(panel, /clientFetch\("\/crew-assignments"/);
  assert.match(panel, /clientFetch\(`\/crew-assignments\/\$\{jobCrewAssignmentId\}`/);
  assert.match(panel, /clientFetch<AssignableMember\[\]>\("\/crew-groups\/assignable-members"\)/);
  assert.match(panel, /role="alert"/);
  assert.match(panel, /No crew groups yet/);
});
