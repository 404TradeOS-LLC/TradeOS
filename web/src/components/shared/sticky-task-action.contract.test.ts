import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("StickyTaskAction sticks above the Control Dock with safe-area clearance", async () => {
  const source = await readSource("./sticky-task-action.tsx");

  assert.match(source, /sticky bottom-\[var\(--control-dock-clearance\)\]/);
  assert.match(source, /z-10/);
  assert.match(source, /backdrop-blur/);
  assert.match(source, /border-t border-border\/70 bg-card\/95/);
});

test("StickyTaskAction goes static only where the dock hides", async () => {
  const source = await readSource("./sticky-task-action.tsx");

  // #1393 (Dec 11, 2026): the Control Dock is fixed below 1900px, so going
  // static at md left the in-flow Continue button sliding under the dock at
  // tablet widths, where the dock intercepted its taps. The shell stays
  // sticky until min-[1900px] — exactly where the dock hides.
  assert.match(source, /min-\[1900px\]:static/);
  assert.match(source, /min-\[1900px\]:bg-transparent/);
  assert.match(source, /min-\[1900px\]:border-0/);
  assert.doesNotMatch(source, /md:static/);
  assert.match(source, /md:w-auto/);
});

test("StickyTaskAction renders one dominant full-width primary action with a 44px target", async () => {
  const source = await readSource("./sticky-task-action.tsx");

  assert.match(source, /export function StickyTaskAction/);
  assert.match(source, /<Button/);
  assert.match(source, /min-h-11 w-full/);
  assert.match(source, /\{label\}/);
  assert.match(source, /disabled=\{disabled\}/);
});

test("StickyTaskAction shows the supporting hint only when provided", async () => {
  const source = await readSource("./sticky-task-action.tsx");

  assert.match(source, /\{hint \? <p className="mt-2 text-xs text-muted-foreground">\{hint\}<\/p> : null\}/);
});

test("Site Visit form uses the shared StickyTaskAction instead of its own sticky shell", async () => {
  const form = await readSource("../projects/site-visit-form.tsx");

  assert.match(form, /<StickyTaskAction/);
  assert.match(form, /label=\{isPending \? "Saving visit…" : editingVisit \? "Save visit changes" : "Finish Visit"\}/);
  assert.match(form, /type="submit"/);
  assert.match(form, /disabled=\{isPending\}/);
  assert.match(form, /Finish Visit saves this capture/);
  assert.doesNotMatch(form, /sticky bottom-/);
});

test("Estimate builder uses the shared StickyTaskAction instead of its own fixed shell (DES-10-F6)", async () => {
  const builder = await readSource("../../app/(app)/projects/[id]/estimates/[estimateId]/builder.tsx");

  assert.match(builder, /<StickyTaskAction/);
  assert.match(builder, /label=\{scopeSavePending \? "Saving scope…" : "Continue to items"\}/);
  assert.match(builder, /label="Continue to price"/);
  assert.match(builder, /label="Continue to review"/);
  assert.match(builder, /label=\{finalizePending \? "Finalizing…" : finalizeError \? "Retry finalization" : "Finalize estimate"\}/);
  assert.match(builder, /disabled=\{scopeSavePending\}/);
  // DES-10-F2 + decision 22-B: the Finalize action is gated by the
  // Review readiness checklist, not by the line count — a $0 estimate
  // finalizes once the checklist is complete.
  assert.match(builder, /disabled=\{finalizePending \|\| !reviewChecklistComplete\}/);
  assert.doesNotMatch(builder, /function EstimateStageAction/);
  assert.doesNotMatch(builder, /fixed inset-x-0/);
  assert.doesNotMatch(builder, /sticky bottom-/);
});

test("Athena workspace composer stays inline — StickyTaskAction does not fit (assessed 2026-11-23)", async () => {
  const workspace = await readSource("../athena/athena-workspace.tsx");

  // Settled no-fit, assessed 2026-11-23 after PR #1029 merged: the composer
  // is a multi-element form — a Textarea plus a Send button plus
  // scope-disclosure text — not one dominant action. StickyTaskAction
  // renders exactly one Button plus an optional hint and has no slot for
  // the input; its shell wraps only the action, while the composer sticks
  // as a whole form; and it expresses one sticky mode (dock-clearance bottom,
  // static at min-[1900px]) while the composer has two (page mode above the dock at
  // every width, sheet mode at bottom-0). Migrating would split
  // the form, change the mobile layout (full-width Send, disclosure below),
  // or gut the component with a children slot. Keep the inline composer.
  assert.match(workspace, /sticky bottom-\[var\(--control-dock-clearance\)\] backdrop-blur/);
  assert.doesNotMatch(workspace, /StickyTaskAction/);
});
