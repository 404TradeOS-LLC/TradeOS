import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  draftProvenanceBanner,
  eligibleIntakePhotos,
  formatMoney,
  resolveIntakePhotoSelection,
  type MaterialIntakeDraft,
} from "./material-intake.ts";

const PROJECT_ID = "22222222-2222-4222-8222-222222222222";

test("eligibleIntakePhotos keeps stored JPEG photos only, never legacy fileUrl rows", () => {
  const photos = eligibleIntakePhotos([
    {
      id: "a",
      fileType: "photo",
      fileName: "jobsite.jpg",
      storagePath: `${PROJECT_ID}/44444444-4444-4444-8444-444444444444-jobsite.jpg`,
    },
    { id: "b", fileType: "photo", fileName: "legacy.jpg", storagePath: null },
    {
      id: "c",
      fileType: "photo",
      fileName: "shot.png",
      storagePath: `${PROJECT_ID}/44444444-4444-4444-8444-444444444444-shot.png`,
    },
    {
      id: "d",
      fileType: "document",
      fileName: "plans.jpg",
      storagePath: `${PROJECT_ID}/44444444-4444-4444-8444-444444444444-plans.jpg`,
    },
  ]);
  assert.deepEqual(
    photos.map((photo) => photo.id),
    ["a"],
  );
  // The option shape carries no URL field at all (#870).
  assert.equal("fileUrl" in photos[0], false);
});

function draft(overrides: Partial<MaterialIntakeDraft>): MaterialIntakeDraft {
  return {
    source: "jobsite_photo",
    requiresReview: true,
    customerFacing: false,
    provenance: "fixture",
    warnings: [],
    lines: [],
    unquantifiedNotes: [],
    pricedSubtotal: 0,
    unpricedLineCount: 0,
    staleLineCount: 0,
    ...overrides,
  };
}

test("fixture drafts always carry a sample-data banner with the reason", () => {
  assert.match(
    draftProvenanceBanner(draft({ fallbackReason: "flag-off" })) ?? "",
    /Sample data — not from your photo or note.*Live extraction is off/,
  );
  assert.match(
    draftProvenanceBanner(draft({ fallbackReason: "spend-cap-reached" })) ?? "",
    /spend cap is reached/,
  );
  assert.equal(draftProvenanceBanner(draft({ provenance: "gemini" })), null);
});

test("formatMoney renders unpriced lines honestly", () => {
  assert.equal(formatMoney(null), "Unpriced");
  assert.equal(formatMoney(12.5), "$12.50");
});

test("panel is dark-gated on capabilities and sends ids only", () => {
  const panel = readFileSync(
    path.join(process.cwd(), "src/components/projects/material-intake-panel.tsx"),
    "utf8",
  );
  assert.match(panel, /photoIntakeEnabled === true/);
  assert.match(panel, /if \(enabled !== true\) return null/);
  assert.match(panel, /material-intake\/extract/);
  assert.doesNotMatch(panel, /\.fileUrl|accessUrl|storagePath/);
  assert.match(panel, /Sample data|sample data/);
  assert.match(panel, /Review required/);
});

test("resolveIntakePhotoSelection reconciles stale/empty selection with current photos", () => {
  const photos = [
    { id: "a", fileName: "a.jpg", storagePath: "p/a.jpg" },
    { id: "b", fileName: "b.jpg", storagePath: "p/b.jpg" },
  ];
  assert.equal(resolveIntakePhotoSelection([], ""), "");
  assert.equal(resolveIntakePhotoSelection(photos, ""), "a");
  assert.equal(resolveIntakePhotoSelection(photos, "gone"), "a");
  assert.equal(resolveIntakePhotoSelection(photos, "b"), "b");
});
