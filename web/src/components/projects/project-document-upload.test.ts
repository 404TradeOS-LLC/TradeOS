import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "project-document-upload.tsx"), "utf8");

test("documents picker allows selecting several files in one pass", () => {
  assert.match(source, /type="file"\s*\n\s*multiple/);
  assert.match(source, /Drag files here or tap to browse/);
});

test("documents upload shows each file's result", () => {
  assert.match(source, /uploadResults\.map/);
  assert.match(source, /Uploaded: \$\{result\.fileName\}/);
  assert.match(source, /Failed: \$\{result\.fileName\}/);
});

test("dropped files are assigned to the picker instead of being discarded", () => {
  assert.match(source, /fileInputRef\.current\.files = dropped/);
});

test("batch sends one bounded request per file, not one oversized request", () => {
  assert.match(source, /for \(const file of files\)/);
  assert.match(source, /formData\.set\("file", file\)/);
  assert.match(source, /Each document must be 4MB or smaller\./);
});

test("selection clears only when nothing failed; failures stay retryable", () => {
  // Field-offline packet decision 5: a failed file must not force a
  // re-pick, and retry must not re-upload successes.
  assert.match(source, /fileInputRef\.current\.value = ""/);
  assert.match(source, /setSelectedNames\(\[\]\)/);
  assert.match(source, /setFailedFiles\(stillFailed\)/);
  assert.match(source, /uploadFiles\(failedFiles, fileType\)/);
  assert.match(source, /Retry \$\{failedFiles\.length\} failed files/);
});
