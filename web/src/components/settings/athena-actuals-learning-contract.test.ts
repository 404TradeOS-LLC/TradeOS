import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("notice actions are equal weight and record acknowledgement choice", async () => {
  const notice = await source("../shared/athena-actuals-notice.tsx");
  const buttons = notice.match(/variant="outline"\s+className="min-h-11 w-full sm:w-auto"/g);
  assert.equal(buttons?.length, 2, "keep-on and turn-off share variant and size");
  assert.match(notice, /acknowledge\("keep_on"\)/);
  assert.match(notice, /acknowledge\("turn_off"\)/);
  assert.match(notice, /actualsNoticeVisible\(status\)/);
  // 390px: side-by-side nowrap buttons clip the keep-on label; stack them.
  assert.match(notice, /flex flex-col gap-3 sm:flex-row/);
});

test("notice mounts in the app shell; panel mounts in Settings AI section", async () => {
  const [layout, settings] = await Promise.all([
    source("../../app/(app)/layout.tsx"),
    source("./settings-console.tsx"),
  ]);
  assert.match(layout, /<AthenaActualsNotice \/>/);
  assert.match(settings, /selectedSection\.id === "ai" && initialWorkspaceData\.canManageWorkspace \? <AthenaActualsLearningPanel \/>/);
});

test("settings panel: toggle, two-step forget, server copy", async () => {
  const panel = await source("./athena-actuals-learning-panel.tsx");
  assert.match(panel, /role="switch"/);
  assert.match(panel, /aria-checked=\{status\.orgEnabled\}/);
  assert.match(panel, /confirmingForget/);
  assert.match(panel, /\/forget/);
  assert.match(panel, /status\?\.notice\.settings/);
  assert.doesNotMatch(panel, /Got it — keep learning on/, "copy is not hard-coded client-side");
});

test("closeout prompt: three decisions, only unconfirmed completed jobs", async () => {
  const [prompt, workspace] = await Promise.all([
    source("../projects/athena-actuals-closeout-prompt.tsx"),
    source("../projects/project-workspace.tsx"),
  ]);
  assert.match(prompt, /decide\(job\.id, "complete"\)/);
  assert.match(prompt, /decide\(job\.id, "not_yet"\)/);
  assert.match(prompt, /decide\(job\.id, "exclude"\)/);
  assert.match(prompt, /!status\.confirmedJobIds\.includes\(job\.id\)/);
  assert.match(prompt, /!status\.excludedJobIds\.includes\(job\.id\)/);
  assert.match(workspace, /<AthenaActualsCloseoutPrompt jobs=\{jobs\} \/>/);
});

test("builder surfacing is ask-first: tap applies, render never does", async () => {
  const [suggestions, builder] = await Promise.all([
    source("../estimate/athena-actuals-suggestions.tsx"),
    source("../../app/(app)/projects/[id]/estimates/[estimateId]/builder.tsx"),
  ]);
  assert.match(suggestions, /onClick=\{\(\) => onApply\(markup\.suggestedPct\)\}/);
  assert.doesNotMatch(suggestions, /useEffect/, "no effect may apply a suggestion");
  assert.match(suggestions, /ACTUALS_SUGGESTION_LABEL/);
  assert.match(builder, /<AthenaActualsMarkupOption/);
  assert.match(builder, /<AthenaActualsVarianceHeadsUps/);
  assert.match(builder, /applySuggestedMarkup\.mutate\(\{ kind: "legacy", markupPct \}\)/);
});
