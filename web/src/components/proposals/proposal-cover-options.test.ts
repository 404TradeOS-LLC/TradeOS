import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wrapper = readFileSync(new URL("./proposal-cover-options.tsx", import.meta.url), "utf8");
const previewPage = readFileSync(
  new URL("../../app/(app)/projects/[id]/proposals/[proposalId]/preview/page.tsx", import.meta.url),
  "utf8",
);

// Cover picker mounted in the proposal generate/preview flow (Dec 27):
// includeCover + {projectId, fileId} only, never a URL; preview only.
test("picker mounts on the proposal PDF preview with stripped file options", () => {
  assert.match(previewPage, /<ProposalCoverOptions/);
  assert.match(previewPage, /coverModeIncludesCover\(documentSettingsResult\.value\.defaultCoverMode\)/);
  // Only id/fileName/fileType cross to the client — no URL/path fields.
  const mount = previewPage.slice(previewPage.indexOf("<ProposalCoverOptions"));
  assert.doesNotMatch(mount.slice(0, mount.indexOf("/>")), /fileUrl|storagePath/);
});

test("threading carries includeCover and the stored reference only", () => {
  assert.match(wrapper, /<CoverPicturePicker/);
  assert.match(wrapper, /params\.set\("includeCover"/);
  assert.match(wrapper, /params\.set\("coverProjectId", coverImageRef\.projectId\)/);
  assert.match(wrapper, /params\.set\("coverFileId", coverImageRef\.fileId\)/);
  assert.doesNotMatch(wrapper, /fileUrl|storagePath|coverImageUrl/);
  assert.match(wrapper, /Preview only — nothing is sent/);
});
