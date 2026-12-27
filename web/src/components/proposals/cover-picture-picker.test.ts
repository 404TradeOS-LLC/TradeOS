import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const component = readFileSync(new URL("./cover-picture-picker.tsx", import.meta.url), "utf8");

// Cover-picture picker (Dec 26, dark): emits {projectId, fileId} only,
// never a URL/path; SVG/non-images not offered; cover leave-out toggle.
test("picker emits stored reference only, never a URL", () => {
  assert.match(component, /\{ projectId, fileId: event\.target\.value \}/);
  assert.doesNotMatch(component, /fileUrl|storagePath|https?:\/\//);
});

test("picker offers PNG/JPEG only and a no-picture sketch option", () => {
  assert.match(component, /png\|jpe\?g/);
  assert.match(component, /No picture — house sketch/);
});

test("cover leave-out toggle hides the picture choice", () => {
  assert.match(component, /Include cover page/);
  assert.match(component, /includeCover \? \(/);
});
