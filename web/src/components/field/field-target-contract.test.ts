import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Jobs/Field TARGET surfaces mount only behind the dark flag", async () => {
  const fieldPage = await readSource("../../app/(app)/field/page.tsx");
  const needsYouPage = await readSource("../../app/(app)/dashboard/needs-you/page.tsx");
  const config = await readSource("../../lib/field-target-config.ts");

  assert.match(fieldPage, /isFieldTargetEnabled\(\) && Boolean\(settings\.currentUserId\)/);
  assert.match(fieldPage, /fieldTargetEnabled \? \(\s*<FieldSyncCenter/);
  assert.match(needsYouPage, /officeReviewEnabled \? \(/);
  assert.match(needsYouPage, /<FieldOfficeReview items=\{officeReviewItems\}/);
  assert.match(needsYouPage, /if \(!fieldIssuesEnabled && !officeReviewEnabled\)/);
  // Host-independent production fence (packet risk R4).
  assert.match(config, /FIELD_JOBS_FIELD_TARGET_ENABLED !== "true"/);
  assert.match(config, /VERCEL_ENV === "production"/);
  assert.match(config, /TRADEOS_ENVIRONMENT === "production"/);
});

test("sync center and office review stay honest: no customer sends, no money, no saved claim", async () => {
  const syncCenter = await readSource("./field-sync-center.tsx");
  const officeReview = await readSource("../dashboard/field-office-review.tsx");
  const model = await readSource("../../lib/field-sync-model.ts");

  assert.match(syncCenter, /saved on this phone/);
  assert.doesNotMatch(syncCenter, /fetch\(|flushFieldJobNoteAction|sendMail|invoice/i);
  assert.doesNotMatch(officeReview, /fetch\(|invoice|payment/i);
  // Discard-with-reason is enforced in the lane and again server-side.
  assert.match(officeReview, /Discarding a photo requires a reason/);
  // Money/lifecycle kinds are not queueable in this slice.
  assert.doesNotMatch(model, /"expense" \|/);
  assert.doesNotMatch(model, /"job-transition" \|/);
  assert.match(model, /never last-writer-wins|park-and-review/);
});

test("photo queue slice: IndexedDB store, receipt action, sign-out cache purge", async () => {
  const queue = await readSource("../../lib/field-photo-queue.ts");
  const action = await readSource("../../app/actions/field-sync.ts");
  const nav = await readSource("../shared/app-nav.tsx");

  assert.match(queue, /indexedDB\.open/);
  assert.match(queue, /"outbox"|"blobs"|"fieldDay"/);
  assert.match(queue, /otherScopeCount/);
  assert.match(queue, /purgeAllFieldDayCachesIfPresent/);
  // Server recomputes the hash; client hash is never trusted.
  assert.match(action, /createHash\("sha256"\)/);
  assert.match(action, /\/api\/v1\/field-sync\/photos/);
  assert.match(nav, /purgeFieldCacheThenSignOut/);
});
