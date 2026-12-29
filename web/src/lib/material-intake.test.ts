import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  bindIntakeResult,
  draftProvenanceBanner,
  eligibleIntakePhotos,
  formatMoney,
  INTAKE_PHOTO_SIZE_HINT,
  materialIntakeInputKey,
  MAX_INTAKE_PHOTO_BASE64_CHARS,
  MAX_INTAKE_PHOTO_BYTES,
  resolveIntakePhotoSelection,
  shouldAcceptIntakeResponse,
  visibleIntakeResult,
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

test("wrong-photo: draft/error bound to submitted photo hide when the photo list swaps selection", () => {
  // Regression (#1599 follow-up): the saved-photo list can change under
  // the panel (photo deleted/reordered by a parent refresh), silently
  // moving the effective selection to a different photo. A draft or
  // error produced for the old photo must not render under the new one.
  const photosBefore = [
    { id: "a", fileName: "a.jpg", storagePath: "p/a.jpg" },
    { id: "b", fileName: "b.jpg", storagePath: "p/b.jpg" },
  ];
  const submittedKey = materialIntakeInputKey({
    source: "jobsite_photo",
    projectId: PROJECT_ID,
    fileId: resolveIntakePhotoSelection(photosBefore, "a"),
  });
  const boundDraft = bindIntakeResult(submittedKey, draft({ provenance: "gemini" }));
  const boundError = bindIntakeResult(submittedKey, "That photo could not be read.");

  // Photo "a" disappears from the list; effective selection becomes "b"
  // without any user action in the panel.
  const photosAfter = [photosBefore[1]];
  const currentKey = materialIntakeInputKey({
    source: "jobsite_photo",
    projectId: PROJECT_ID,
    fileId: resolveIntakePhotoSelection(photosAfter, "a"),
  });
  assert.notEqual(currentKey, submittedKey);
  assert.equal(visibleIntakeResult(boundDraft, currentKey), null);
  assert.equal(visibleIntakeResult(boundError, currentKey), null);

  // Same input again (list restored): the result is that photo's own
  // draft, so showing it is correct.
  assert.equal(visibleIntakeResult(boundDraft, submittedKey)?.provenance, "gemini");
  assert.equal(visibleIntakeResult(null, submittedKey), null);
});

test("wrong-photo: in-flight response is discarded when selection/project/note changes", () => {
  const submittedKey = materialIntakeInputKey({
    source: "jobsite_photo",
    projectId: PROJECT_ID,
    fileId: "a",
  });
  // Unchanged input: accept.
  assert.equal(shouldAcceptIntakeResponse(submittedKey, submittedKey), true);
  // Photo swapped by a list change while the request was pending.
  assert.equal(
    shouldAcceptIntakeResponse(
      submittedKey,
      materialIntakeInputKey({ source: "jobsite_photo", projectId: PROJECT_ID, fileId: "b" }),
    ),
    false,
  );
  // Same photo id under a different project is a different input.
  assert.equal(
    shouldAcceptIntakeResponse(
      submittedKey,
      materialIntakeInputKey({
        source: "jobsite_photo",
        projectId: "33333333-3333-4333-8333-333333333333",
        fileId: "a",
      }),
    ),
    false,
  );
  // Mode switch to note text, and note edits, obsolete a note response;
  // whitespace-only edits do not (the submitted body is trimmed).
  const noteKey = materialIntakeInputKey({
    source: "handwritten_note",
    projectId: PROJECT_ID,
    noteText: "40 corner CMU",
  });
  assert.equal(shouldAcceptIntakeResponse(noteKey, submittedKey), false);
  assert.equal(
    shouldAcceptIntakeResponse(
      noteKey,
      materialIntakeInputKey({
        source: "handwritten_note",
        projectId: PROJECT_ID,
        noteText: "41 corner CMU",
      }),
    ),
    false,
  );
  assert.equal(
    shouldAcceptIntakeResponse(
      noteKey,
      materialIntakeInputKey({
        source: "handwritten_note",
        projectId: PROJECT_ID,
        noteText: "  40 corner CMU\n",
      }),
    ),
    true,
  );
});

test("panel binds draft/error to the submitted input and discards obsolete responses", () => {
  const panel = readFileSync(
    path.join(process.cwd(), "src/components/projects/material-intake-panel.tsx"),
    "utf8",
  );
  assert.match(panel, /materialIntakeInputKey/);
  assert.match(panel, /visibleIntakeResult/);
  assert.match(panel, /shouldAcceptIntakeResponse\(submittedInputKey, currentInputKeyRef\.current\)/);
  assert.match(panel, /bindIntakeResult\(submittedInputKey/);
  // Oversize eligibility is stated before submission, not only on refusal.
  assert.match(panel, /INTAKE_PHOTO_SIZE_HINT/);
});

test("intake photo size budget mirrors the server base64 cap", () => {
  // Server: ATHENA_PHOTO_MAX_BASE64_CHARS = 700_000 (athena-transport).
  assert.equal(MAX_INTAKE_PHOTO_BASE64_CHARS, 700_000);
  const base64Chars = (bytes: number) => 4 * Math.ceil(bytes / 3);
  assert.ok(base64Chars(MAX_INTAKE_PHOTO_BYTES) <= MAX_INTAKE_PHOTO_BASE64_CHARS);
  assert.ok(base64Chars(MAX_INTAKE_PHOTO_BYTES + 1) > MAX_INTAKE_PHOTO_BASE64_CHARS);
  assert.match(INTAKE_PHOTO_SIZE_HINT, /0\.5 MB/);
  assert.match(INTAKE_PHOTO_SIZE_HINT, /smaller copy|Note text/);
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
