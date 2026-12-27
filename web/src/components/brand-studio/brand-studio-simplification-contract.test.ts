import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Brand Studio is the single BrandProfile editor with write-only inputs cut (Lane F)", async () => {
  const source = await readSource("./brand-studio-console.tsx");

  // Consumed controls survive.
  for (const label of [
    "Company display name", "Tagline", "License number", "Insurance summary",
    "Bonding summary", "Website", "Phone", "Address line 1",
    "Powered by TradeOS", "Show license number", "Show insurance summary",
    "Typography style", "Primary color",
  ]) {
    assert.ok(source.includes(label), `${label} must remain editable`);
  }
  // Write-only inputs are gone from the UI; stored values round-trip via
  // the whole-object PUTs, and #1641's document-settings section is the
  // place wired document controls return.
  for (const label of [
    "Years in business", "Service areas", "Certifications", "Review links",
    "Financing links", "Social links", "Light logo URL", "Cover image URL",
    "Primary logo URL", "Default document theme", "Proposal style",
    "Invoice style", "Contract style", "Cover mode", "Header style",
    "Footer style", "Email signature", "Show social links",
    "Show Google rating/reviews", "Asset type", "Mime type",
    "Completion", "Derived logos",
  ]) {
    assert.ok(!source.includes(`label="${label}"`), `${label} must not be editable`);
  }
  assert.match(source, /body: JSON\.stringify\(settings\.profile\)/);
  assert.match(source, /body: JSON\.stringify\(settings\.documentSettings\)/);
});

test("Brand Studio is read-only for non-admins with a sticky dirty-aware save", async () => {
  const source = await readSource("./brand-studio-console.tsx");
  const page = await readSource("../../app/(app)/brand-studio/page.tsx");

  assert.match(page, /canManageWorkspace=\{access\.settings\?\.canManageWorkspace \?\? false\}/);
  // A failed role lookup is distinct from a successful non-manager result:
  // still read-only, but the banner discloses the failure + recovery.
  assert.match(page, /accessLookupFailed=\{access\.lookupFailed\}/);
  assert.match(source, /couldn&apos;t verify your workspace role/);
  assert.match(source, /reload the page to try again/);
  // Editing is disabled while a save is pending so mid-save edits cannot
  // be overwritten by reconciliation from the submitted snapshot.
  assert.match(source, /<fieldset disabled=\{!canManageWorkspace \|\| isSaving\}/);
  assert.match(source, /Read-only: Brand Studio can be changed by an owner or admin/);
  assert.match(source, /sticky bottom-4/);
  assert.match(source, /disabled=\{!canManageWorkspace \|\| !dirty \|\| isSaving/);
  assert.match(source, /beforeunload/);
  // In-app link navigation is guarded too (beforeunload misses it).
  assert.match(source, /Leave Brand Studio and discard unsaved changes\?/);
  assert.match(source, /document\.addEventListener\("click", onDocumentClick, true\)/);
  // A committed registry deletion reconciles the saved baseline, so it
  // does not leave the console reporting unsaved changes.
  assert.match(source, /setSavedSettings\(\(current\) => \{\s*const nextAssets = current\.assets\.filter/);
  // Sequential save names the part that failed.
  assert.match(source, /Profile saved; document settings did not/);
});
