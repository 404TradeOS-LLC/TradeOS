import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const source = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("Today exposes the compact existing Athena workspace first and no stale directional copy", async () => {
  const today = await source("../dashboard/today-experience.tsx");
  // 2026-12-02: the Athena block is no longer the page title. The toggle
  // header ("Athena" / "Operations partner") is gone; the compact composer
  // card sits below the greeting hero and before the stats, on the today
  // view only. The full workspace still lives at /athena.
  const workspacePosition = today.indexOf("<AthenaWorkspace");
  const heroPosition = today.indexOf('className="today-hero"');
  const metricsPosition = today.indexOf('aria-label="Operational indicators"');
  assert.ok(workspacePosition > heroPosition, "composer card sits below the greeting hero");
  assert.ok(workspacePosition >= 0 && workspacePosition < metricsPosition, "composer card comes before the stats");
  assert.equal(today.split("<AthenaWorkspace").length - 1, 1);
  assert.doesNotMatch(today, /athenaOpen|today-athena-toggle|Operations partner/);
  assert.match(today, /selectedScope=\{\{ page: "\/dashboard" \}\} scopeOptions=\{buildAthenaScopeOptions\(data\)\} compact/);
  assert.doesNotMatch(today, /operational records remain available above/);
});

test("contractor can edit or remove any retained note and retry without truncation", async () => {
  const workspace = await source("./athena-workspace.tsx");
  assert.match(workspace, /contractorNotes\.map\(/);
  assert.match(workspace, /setContractorNotes\(/);
  assert.match(workspace, /aria-label=\{\x60Estimate note \$\{index \+ 1\}\x60\}/);
  assert.match(workspace, /Remove note/);
  assert.match(workspace, /makeAthenaEstimateDraft\(/);
  assert.match(workspace, /onClick=\{prepareEstimate\}/);
});

test("preset starter prompts never become contractor-owned scope by pressing Send unchanged", async () => {
  const workspace = await source("./athena-workspace.tsx");
  assert.match(workspace, /selectedStarter/);
  assert.match(workspace, /trimmed !== selectedStarter/);
  assert.match(workspace, /setSelectedStarter\(starter\)/);
  assert.match(workspace, /setSelectedStarter\(null\)/);
});

// 2026-11-25 draft-refusal regression (production side effect): every typed
// message auto-appended to the estimate notes, so plain questions became
// Estimate notes 1-3. Notes are now added only by an explicit tap on the
// message itself.
test("plain questions never become estimate notes without an explicit add", async () => {
  const workspace = await source("./athena-workspace.tsx");
  assert.match(workspace, /Add to estimate notes/);
  assert.match(workspace, /canAddToEstimate/);
  assert.doesNotMatch(workspace, /setContractorNotes\(\(current\) => \[\.\.\.current, \{ id: userId, text: trimmed \}\]\)/);
});

test("estimate handoff is permission- and actor-gated in both Today and full Athena", async () => {
  const workspace = await source("./athena-workspace.tsx");
  const today = await source("../dashboard/today-experience.tsx");
  const route = await source("../../app/(app)/athena/page.tsx");
  assert.match(workspace, /canCreateEstimate && estimateHandoffIdentity/);
  assert.match(today, /canUseUniversalCreate\("estimate", data\.viewer\.role/);
  assert.match(route, /getAthenaEstimateHandoffAuth/);
  assert.match(workspace, /sessionStorage\.setItem\(ATHENA_ESTIMATE_DRAFT_KEY, payload\)/);
});

test("Project scope form only consumes identity-matched handoff and remains editable before authorized submission", async () => {
  const form = await source("../../app/(app)/projects/new/form.tsx");
  const route = await source("../../app/(app)/projects/new/page.tsx");
  assert.match(form, /sessionStorage\.removeItem\(ATHENA_ESTIMATE_DRAFT_KEY\)/);
  assert.match(form, /readAthenaEstimateDraft\(raw, Date\.now\(\), estimateHandoffIdentity \?\? ""\)/);
  assert.match(form, /value=\{scopeValue\}/);
  assert.match(form, /onChange=\{\(event\) => setScopeValue\(event\.target\.value\)\}/);
  assert.match(form, /action=\{formAction\}/);
  assert.match(route, /getAthenaEstimateHandoffAuth/);
});

// A prop update alone leaves controlled React state intact. The identity key
// must force a fresh component instance on both sides of the handoff.
test("actor and organization changes remount both the composer and Project scope form", async () => {
  const today = await source("../dashboard/today-experience.tsx");
  const athena = await source("../../app/(app)/athena/page.tsx");
  const project = await source("../../app/(app)/projects/new/page.tsx");

  assert.match(today, /<AthenaWorkspace key=\{data\.viewer\.estimateHandoffIdentity \?\? "no-estimate-handoff"\}/);
  assert.match(athena, /<AthenaWorkspace\s+key=\{handoff\.identity \?\? "no-estimate-handoff"\}/);
  assert.match(project, /<NewProjectForm\s+key=\{handoff\?\.identity \?\? "no-estimate-handoff"\}/);
});
