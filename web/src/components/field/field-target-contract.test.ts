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
  assert.match(needsYouPage, /officeReviewEnabled \? \(\s*<FieldOfficeReview/);
  assert.match(needsYouPage, /if \(!fieldIssuesEnabled && !officeReviewEnabled\)/);
  // Host-independent production fence (packet risk R4).
  assert.match(config, /FIELD_JOBS_FIELD_TARGET_ENABLED !== "true"/);
  assert.match(config, /VERCEL_ENV === "production"/);
  assert.match(config, /TRADEOS_ENVIRONMENT === "production"/);
});

test("sync center and office review stay honest: no sends, no money, no saved claim", async () => {
  const syncCenter = await readSource("./field-sync-center.tsx");
  const officeReview = await readSource("../dashboard/field-office-review.tsx");
  const model = await readSource("../../lib/field-sync-model.ts");

  assert.match(syncCenter, /saved on this phone/);
  assert.doesNotMatch(syncCenter, /fetch\(|flushFieldJobNoteAction|sendMail|invoice/i);
  assert.doesNotMatch(officeReview, /fetch\(|onClick|invoice|payment/i);
  // Money/lifecycle kinds are not queueable in this slice.
  assert.doesNotMatch(model, /"expense" \|/);
  assert.doesNotMatch(model, /"job-transition" \|/);
  assert.match(model, /never last-writer-wins|park-and-review/);
});
