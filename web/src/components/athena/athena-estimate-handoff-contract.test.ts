import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const source = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("Today exposes the compact existing Athena workspace first and no stale directional copy", async () => {
  const today = await source("../dashboard/today-experience.tsx");
  // Canonical frames 1245:2446/1245:2492: Athena first below 1024px,
  // hero/nav above Athena at desktop. The keyed blocks are emitted in
  // DOM order matching the active breakpoint so keyboard focus follows
  // the visual order at both widths; CSS pins the visual positions.
  const workspacePosition = today.indexOf("<AthenaWorkspace");
  const metricsPosition = today.indexOf('aria-label="Operational indicators"');
  assert.ok(workspacePosition >= 0 && workspacePosition < metricsPosition, "composer card comes before the stats");
  assert.match(today, /window\.matchMedia\("\(min-width: 1024px\)"\)/);
  assert.match(today, /!desktopOverview \? \[athenaBlock, heroBlock, navBlock\] : \[heroBlock, navBlock, athenaBlock\]/);
  assert.equal(today.split("<AthenaWorkspace").length - 1, 1);
  assert.doesNotMatch(today, /athenaOpen|today-athena-toggle|Operations partner/);
  assert.match(today, /selectedScope=\{\{ page: "\/dashboard" \}\} scopeOptions=\{buildAthenaScopeOptions\(data\)\} compact/);
  assert.doesNotMatch(today, /operational records remain available above/);
});

test("contractor can edit or remove any retained note and retry without truncation", async () => {
  const workspace = await source("./athena-workspace.tsx");
  const review = await source("./athena-review-notes.tsx");
  assert.match(workspace, /contractorNotes\.map\(/);
  assert.match(workspace, /setContractorNotes\(/);
  assert.match(workspace, /aria-label=\{\x60Estimate note \$\{index \+ 1\}\x60\}/);
  assert.match(workspace, /Remove note/);
  // Standalone review screen (Dec 26): workspace hands notes to
  // /athena/review-notes, where edit/remove/retry-without-truncation
  // happens before the estimate draft is prepared.
  assert.match(workspace, /makeAthenaReviewNotes\(/);
  assert.match(workspace, /onClick=\{prepareEstimate\}/);
  assert.match(review, /notes\.map\(/);
  assert.match(review, /Remove note/);
  assert.match(review, /makeAthenaEstimateDraft\(/);
  assert.match(review, /no silent truncation/);
});

test("preset starter prompts never become contractor-owned scope by pressing Send unchanged", async () => {
  const workspace = await source("./athena-workspace.tsx");
  assert.match(workspace, /selectedStarter/);
  assert.match(workspace, /trimmed !== selectedStarter/);
  assert.match(workspace, /setSelectedStarter\(starter\)/);
  assert.match(workspace, /setSelectedStarter\(null\)/);
});

// PR #1563 review: appending a space to a starter cleared selectedStarter
// in both composer variants while the trimmed submission stayed the
// verbatim starter, making it eligible for estimate notes. Eligibility
// is decided from the normalized submitted text against the active
// starter prompts, so whitespace-only edits cannot admit a starter;
// substantive contractor-authored text stays eligible.
test("whitespace-only edits cannot make a starter eligible for estimate notes", async () => {
  const workspace = await source("./athena-workspace.tsx");
  assert.match(workspace, /function normalizeStarterText\(text: string\): string \{\s*return text\.trim\(\)\.replace\(\/\\s\+\/g, " "\);/);
  assert.match(workspace, /const normalized = normalizeStarterText\(trimmed\);/);
  assert.match(workspace, /\(starters \?\? STARTERS\)\.some\(\s*\(starter\) => normalizeStarterText\(starter\) === normalized/);
  assert.match(workspace, /canAddToEstimate: !options\.photo && trimmed !== selectedStarter && !isStarterPrompt/);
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
  const review = await source("./athena-review-notes.tsx");
  assert.match(workspace, /canCreateEstimate && estimateHandoffIdentity/);
  assert.match(today, /canUseUniversalCreate\("estimate", data\.viewer\.role/);
  assert.match(route, /getAthenaEstimateHandoffAuth/);
  assert.match(workspace, /sessionStorage\.setItem\(ATHENA_REVIEW_NOTES_KEY, payload\)/);
  assert.match(review, /canCreateEstimate && identity/);
  assert.match(review, /sessionStorage\.setItem\(ATHENA_ESTIMATE_DRAFT_KEY, payload\)/);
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
