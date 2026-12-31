import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Contract for the Dec 29, 2026 Figma named-component extraction: the seven
// Figma component groups that had no named code counterpart (gap C table),
// built dark/unused. Skeleton + Radio live in the separate primitives PR
// (PR 1762) and are intentionally not duplicated here. The contract is:
// token-only styling, delegation to the existing equivalent where one
// exists (no parallel UI system), text-carried state (never color alone),
// and no capability claims (no fetch/send/queue in presentational shells).
const FILES: Record<string, string> = {
  RecordRow: "./record-row.tsx",
  WorkspaceHeader: "./workspace-header.tsx",
  ControlDock: "./control-dock.tsx",
  ScopeComposer: "../athena/scope-composer.tsx",
  FreshnessIndicator: "../costbook/freshness-indicator.tsx",
  SupplierPriceRow: "../costbook/supplier-price-row.tsx",
  JobActualComparison: "../projects/job-actual-comparison.tsx",
  FieldRecord: "../field/field-record.tsx",
  FieldSyncState: "../field/field-sync-state.tsx",
  PhotoEvidence: "../field/photo-evidence.tsx",
};

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

for (const [name, path] of Object.entries(FILES)) {
  test(`${name} is token-styled, exported, and capability-free`, async () => {
    const source = await readSource(path);
    assert.match(source, new RegExp(`export function ${name}\\b`));
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, "no hex colors; use design tokens");
    assert.doesNotMatch(
      source,
      /\bfetch\(|clientApi|localStorage|indexedDB/,
      "presentational shell: no network or storage capability"
    );
    assert.match(source, /data-slot=/);
  });
}

test("RecordRow and WorkspaceHeader delegate to the existing equivalents", async () => {
  assert.match(await readSource(FILES.RecordRow), /<ListRowLink/);
  assert.match(await readSource(FILES.WorkspaceHeader), /<PageHeader/);
});

test("ControlDock keeps the dock token, 44px targets, and aria-current", async () => {
  const source = await readSource(FILES.ControlDock);
  assert.match(source, /--control-dock-height/);
  assert.match(source, /min-h-11/);
  assert.match(source, /aria-current=\{item\.active \? "page" : undefined\}/);
  assert.match(source, /bg-primary text-primary-foreground/, "center Create is copper-filled");
});

test("ScopeComposer is labelled, hint-linked, and submit-gated on text", async () => {
  const source = await readSource(FILES.ScopeComposer);
  assert.match(source, /<Label htmlFor=\{fieldId\}>/);
  assert.match(source, /aria-describedby=\{hint \? hintId : undefined\}/);
  assert.match(source, /value\.trim\(\)\.length > 0/);
  assert.match(source, /onSubmitScope\(value\.trim\(\)\)/);
});

test("freshness and sync state are carried by text, not color alone", async () => {
  const freshness = await readSource(FILES.FreshnessIndicator);
  assert.match(freshness, /label: string/, "evidence label is required");
  assert.match(freshness, /role=\{state === "fresh" \? undefined : "status"\}/);
  const sync = await readSource(FILES.FieldSyncState);
  assert.match(sync, /role="status"/);
  assert.match(sync, /motion-reduce:animate-none/);
  for (const status of ["synced", "queued", "syncing", "conflict", "offline"]) {
    assert.match(sync, new RegExp(`${status}: \\{ label:`));
  }
});

test("money surfaces never invent a figure", async () => {
  const row = await readSource(FILES.SupplierPriceRow);
  assert.match(row, /No price recorded/);
  assert.doesNotMatch(row, /\$0/, "unknown price is never rendered as $0");
  const comparison = await readSource(FILES.JobActualComparison);
  assert.match(comparison, /Not recorded/);
  assert.match(comparison, /<caption/);
  assert.match(comparison, /scope="row"/);
});

test("PhotoEvidence requires alt text and states the not-uploaded case", async () => {
  const source = await readSource(FILES.PhotoEvidence);
  assert.match(source, /alt: string/, "alt is required, never decorative");
  assert.match(source, /Photo not uploaded yet/);
});

// Adoption (2026-12-31): the safest unused components now render on real
// surfaces, presentation-only. RecordRow linked rows delegate verbatim to
// ListRowLink; WorkspaceHeader without eyebrow/status is PageHeader inside
// its wrapper; Skeleton replaces hand-rolled animate-pulse divs in the two
// composed skeletons (which keep owning role="status" + the sr-only label).
test("adopted components are used by real surfaces, not only their own files", async () => {
  const projects = await readSource("../../app/(app)/projects/page.tsx");
  assert.match(projects, /<RecordRow/);
  assert.match(projects, /<WorkspaceHeader/);
  assert.match(await readSource("../../app/(app)/customers/[id]/page.tsx"), /<RecordRow/);
  assert.match(await readSource("../projects/recent-documents-card.tsx"), /<RecordRow/);
  for (const composed of ["./document-detail-skeleton.tsx", "./customer-portal-skeleton.tsx"]) {
    const source = await readSource(composed);
    assert.match(source, /<Skeleton/);
    assert.doesNotMatch(source, /animate-pulse/, "pulse lives in the Skeleton primitive only");
    assert.match(source, /role="status"/, "composed skeleton keeps the status role");
  }
});
