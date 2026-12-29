import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  computeDownscaleDimensions,
  isAcceptedSiteVisitPhotoType,
  MAX_SITE_VISIT_PHOTOS,
  MAX_SITE_VISIT_PHOTO_SOURCE_BYTES,
  MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES,
  validateSiteVisitPhotoSelection,
} from "./site-visit-photo-upload.ts";

test("per-photo upload cap fits inside the 4.25MB server-action body limit", () => {
  // The P0 arithmetic: one request per photo, and that request must fit
  // web/next.config.ts bodySizeLimit with multipart overhead to spare.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const config = fs.readFileSync(path.join(here, "..", "..", "next.config.ts"), "utf8");
  assert.match(config, /bodySizeLimit:\s*["']4.25mb["']/);
  assert.ok(MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES < 4.25 * 1024 * 1024);
  assert.equal(MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES, 4 * 1024 * 1024);
});

test("selection validation names each bad file and enforces the count cap", () => {
  const ok = { name: "kitchen.jpg", type: "image/jpeg", size: 3 * 1024 * 1024 };
  assert.deepEqual(validateSiteVisitPhotoSelection([ok]), []);
  // A normal oversize iPhone photo is fine as a source: it gets downscaled.
  assert.deepEqual(
    validateSiteVisitPhotoSelection([{ name: "IMG_1.HEIC", type: "image/heic", size: 6 * 1024 * 1024 }]),
    [],
  );

  const errors = validateSiteVisitPhotoSelection([
    { name: "notes.pdf", type: "application/pdf", size: 1000 },
    { name: "logo.svg", type: "image/svg+xml", size: 1000 },
    { name: "empty.jpg", type: "image/jpeg", size: 0 },
    { name: "huge.jpg", type: "image/jpeg", size: MAX_SITE_VISIT_PHOTO_SOURCE_BYTES + 1 },
  ]);
  assert.equal(errors.length, 4);
  assert.match(errors[0], /notes\.pdf/);
  assert.match(errors[1], /logo\.svg/);
  assert.match(errors[2], /empty\.jpg/);
  assert.match(errors[3], /huge\.jpg.*25MB/);

  const tooMany = validateSiteVisitPhotoSelection(
    Array.from({ length: MAX_SITE_VISIT_PHOTOS + 1 }, (_, i) => ({
      name: `p${i}.jpg`,
      type: "image/jpeg",
      size: 1000,
    })),
  );
  assert.equal(tooMany.length, 1);
  assert.match(tooMany[0], new RegExp(`up to ${MAX_SITE_VISIT_PHOTOS} photos`));
});

test("accepted photo types exclude SVG and non-images", () => {
  assert.equal(isAcceptedSiteVisitPhotoType("image/jpeg"), true);
  assert.equal(isAcceptedSiteVisitPhotoType("image/heic"), true);
  assert.equal(isAcceptedSiteVisitPhotoType("image/svg+xml"), false);
  assert.equal(isAcceptedSiteVisitPhotoType("application/pdf"), false);
  assert.equal(isAcceptedSiteVisitPhotoType(""), false);
});

test("downscale fits the longest edge and never upscales", () => {
  assert.deepEqual(computeDownscaleDimensions(4032, 3024), { width: 1600, height: 1200 });
  assert.deepEqual(computeDownscaleDimensions(3024, 4032), { width: 1200, height: 1600 });
  assert.deepEqual(computeDownscaleDimensions(800, 600), { width: 800, height: 600 });
  assert.deepEqual(computeDownscaleDimensions(1600, 900), { width: 1600, height: 900 });
  assert.deepEqual(computeDownscaleDimensions(0, 900), { width: 0, height: 0 });
});
