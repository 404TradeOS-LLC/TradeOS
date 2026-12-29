import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function readProjectsActionsSource(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return fs.readFileSync(path.join(here, "projects.ts"), "utf8");
}

function readActionSource(action: string): string {
  const source = readProjectsActionsSource();
  const start = source.indexOf(`export async function ${action}`);
  assert.notEqual(start, -1, `expected ${action} to exist`);
  const next = source.indexOf("export async function ", start + 1);
  return source.slice(start, next === -1 ? undefined : next);
}

function readSaveSiteVisitActionSource(): string {
  return readActionSource("saveSiteVisitAction");
}

function readUploadSiteVisitPhotoActionSource(): string {
  return readActionSource("uploadSiteVisitPhotoAction");
}

test("storage-mutating project actions require a server-side session before side effects", () => {
  for (const action of ["uploadSiteVisitPhotoAction", "uploadProjectDocumentAction", "deleteProjectFileAction"]) {
    const actionSource = readActionSource(action);
    assert.match(actionSource, /const token = await getSessionToken\(\);/);
    assert.match(actionSource, /if \(!token\)/);
    assert.ok(actionSource.indexOf("if (!token)") < actionSource.indexOf("storage"), `${action} must guard before storage access`);
  }
});

test("Site Visit save forwards optional Job context and revalidates field surfaces", () => {
  const source = readSaveSiteVisitActionSource();

  assert.match(source, /const jobId = String\(formData\.get\("jobId"\) \?\? ""\)\.trim\(\)/);
  assert.match(source, /jobId: jobId \|\| undefined/);
  assert.match(source, /revalidatePath\("\/dashboard"\)/);
  assert.match(source, /revalidatePath\("\/dispatch"\)/);
  assert.match(source, /revalidatePath\("\/field"\)/);
  // No redirect: the form uploads photos next, then navigates preserving
  // the Job context itself.
  assert.doesNotMatch(source, /redirect\(/);
  assert.match(source, /return \{ savedSiteVisitId \};/);
});

test("Site Visit save refuses bundled photos so notes never die on the body limit", () => {
  const source = readSaveSiteVisitActionSource();
  // The 4.25MB server-action cap rejected the old 4x6MB single request
  // before validation; photos now upload one per request after the save.
  assert.match(source, /bundledPhotos\.length > 0/);
  assert.match(source, /Photos upload one at a time after the visit saves/);
  assert.doesNotMatch(source, /storage\.from\(bucket\)\.upload/);
});

test("Site Visit photo upload accepts exactly one bounded photo per request", () => {
  const source = readUploadSiteVisitPhotoActionSource();
  assert.match(source, /photos\.length !== 1/);
  assert.match(source, /Upload one photo per request\./);
  assert.match(source, /isAcceptedSiteVisitPhotoType\(file\.type\)/);
  assert.match(source, /file\.size > MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES/);
  assert.match(source, /Each photo must be 4MB or smaller after resizing\./);
  assert.doesNotMatch(source, /6MB/);
});

test("Site Visit photo upload authorizes project, crm.write, and visit before Storage", () => {
  const source = readUploadSiteVisitPhotoActionSource();
  const uploadIndex = source.indexOf("supabase.storage.from(bucket).upload");
  assert.notEqual(uploadIndex, -1, "expected storage upload");
  for (const gate of [
    "apiFetch<ProjectFile[]>",
    'hasPermission(currentRole, "crm.write")',
    "visits.some((visit) => visit.id === siteVisitId)",
  ]) {
    const gateIndex = source.indexOf(gate);
    assert.notEqual(gateIndex, -1, `expected gate: ${gate}`);
    assert.ok(gateIndex < uploadIndex, `${gate} must run before the privileged Storage upload`);
  }
});
test("site-photo upload tracks the persisted metadata id so a link failure can be compensated", () => {
  const source = readUploadSiteVisitPhotoActionSource();

  assert.match(source, /let persistedFileId: string \| undefined;/);
  assert.match(source, /apiFetch<ProjectFile>\(`\/api\/v1\/projects\/\$\{projectId\}\/files`/);
  assert.match(source, /persistedFileId = persistedFile\.id;/);
  assert.match(source, /photoFileIds: \[persistedFileId\]/);
});
test("site-photo upload deletes persisted metadata before removing its storage object", () => {
  const source = readUploadSiteVisitPhotoActionSource();
  const catchIndex = source.indexOf("} catch (err) {", source.indexOf("persistedFileId = persistedFile.id"));
  assert.notEqual(catchIndex, -1, "expected a failure compensation block");

  const catchSource = source.slice(catchIndex);
  const metadataDeleteIndex = catchSource.indexOf('method: "DELETE"');
  const storageRemoveIndex = catchSource.indexOf("supabase.storage.from(bucket).remove");

  assert.notEqual(metadataDeleteIndex, -1, "expected metadata compensation delete");
  assert.notEqual(storageRemoveIndex, -1, "expected storage cleanup");
  assert.ok(metadataDeleteIndex < storageRemoveIndex, "metadata must be compensated before its storage object is removed");
});
test("site-photo upload preserves storage when metadata compensation fails", () => {
  const source = readUploadSiteVisitPhotoActionSource();
  assert.match(source, /preserveStorage = true;/);
  assert.match(source, /if \(storagePath && !preserveStorage\)/);
});
test("cleanup failures cannot replace the original photo upload error", () => {
  const source = readUploadSiteVisitPhotoActionSource();
  const catchIndex = source.indexOf("} catch (err) {", source.indexOf("persistedFileId = persistedFile.id"));
  const catchSource = source.slice(catchIndex);

  assert.match(catchSource, /try \{[\s\S]*const \{ error: removeError \} = await supabase\.storage\.from\(bucket\)\.remove\(\[storagePath\]\)[\s\S]*\} catch \(cleanupError\) \{/);
  assert.match(catchSource, /actionErrorMessage\(err, \{ action: "uploadSiteVisitPhotoAction", projectId \}\)/);
});
test("document upload proves project visibility before creating a storage object", () => {
  const source = readActionSource("uploadProjectDocumentAction");
  const preflightIndex = source.indexOf("apiFetch<ProjectFile[]>");
  const uploadIndex = source.indexOf("supabase.storage.from(bucket).upload");

  assert.notEqual(preflightIndex, -1, "expected tenant-scoped project-file preflight");
  assert.notEqual(uploadIndex, -1, "expected storage upload");
  assert.ok(preflightIndex < uploadIndex, "tenant/project visibility must be proven before Storage upload");
});

test("document upload delegates ambiguous failure cleanup to the executable storage workflow", () => {
  const source = readActionSource("uploadProjectDocumentAction");
  assert.match(source, /cleanupUploadedProjectFileAfterMetadataFailure\(/);
});

test("project-file deletion ignores submitted storage paths and delegates authorization ordering to the executable workflow", () => {
  const source = readActionSource("deleteProjectFileAction");
  assert.doesNotMatch(source, /formData\.get\("storagePath"\)/, "storage path must never come from the submitted form");
  assert.match(source, /deleteAuthorizedProjectFileStorage\(/);
});

test("project-file deletion returns to the Documents tab only for the allowlisted request", () => {
  const source = readActionSource("deleteProjectFileAction");
  assert.match(source, /const returnToDocuments = String\(formData\.get\("returnTo"\) \?\? ""\) === "documents";/);
  assert.match(
    source,
    /redirect\(returnToDocuments \? `\/projects\/\$\{projectId\}\?tab=documents` : `\/projects\/\$\{projectId\}\/intake`\);/,
  );
  // The submitted value is compared, never used as a redirect target, so a
  // crafted returnTo cannot become an open redirect; the photo panel keeps
  // its intake landing.
  assert.doesNotMatch(source, /redirect\(`?\$\{?returnTo/);
  assert.match(source, /revalidatePath\(`\/projects\/\$\{projectId\}`\);/);
});

test("photo cleanup failure lands on intake with a partial-deletion notice", () => {
  const source = readActionSource("deleteProjectFileAction");
  assert.match(source, /redirect\(`\/projects\/\$\{projectId\}\/intake\?cleanupFailed=1`\);/);
});

test("change-order create forwards an optional amount so a priced order is created in one step", () => {
  const source = readActionSource("createChangeOrderAction");

  assert.match(source, /const amount = String\(formData\.get\("amount"\) \?\? ""\)\.trim\(\)/);
  assert.match(source, /Use a negative amount for a credit change order\./);
  assert.match(source, /amount: amount \? Number\(amount\) : undefined/);
  assert.match(source, /apiFetch\(`\/api\/v1\/change-orders`/);
});

test("change-order create leaves the amount out when the field is blank", () => {
  const source = readActionSource("createChangeOrderAction");

  // A blank amount must not become 0 via Number("") — it stays undefined so
  // the backend keeps the previous $0-draft behavior.
  assert.match(source, /amount: amount \? Number\(amount\) : undefined/);
});

test("site visit scheduling validates future org-timezone input and reschedules by id", () => {
  const schedule = readActionSource("scheduleSiteVisitAction");
  const reschedule = readActionSource("rescheduleSiteVisitAction");
  assert.match(schedule, /parseFutureSiteVisitTime/);
  assert.match(schedule, /scheduledAt: parsed\.iso/);
  assert.match(reschedule, /site-visits\/\$\{siteVisitId\}/);
  assert.match(reschedule, /method: "PATCH"/);
  // Both scheduling redirects preserve the linked Job so intake cannot
  // silently switch the capture target to another Job's appointment.
  assert.match(schedule, /redirect\(jobId \? \`\/projects\/\$\{projectId\}\/intake\?job=\$\{encodeURIComponent\(jobId\)\}\`/);
  assert.match(reschedule, /const jobId = String\(formData\.get\("jobId"\) \?\? ""\)\.trim\(\)/);
  assert.match(reschedule, /\/intake\?job=\$\{encodeURIComponent\(jobId\)\}/);
});

test("Finish Visit submits explicit completion so notes-only capture completes the visit", () => {
  assert.match(readSaveSiteVisitActionSource(), /complete: true/);
});

test("simplified capture sends two note boxes and reuses the visit on photo-failure retry", () => {
  const source = readSaveSiteVisitActionSource();
  // Exactly two note boxes: scope notes + punch/materials. Arrival/departure
  // and the other cut fields are no longer parsed or sent (stored values
  // stay readable; the backend merges detailsJson).
  assert.match(source, /formData\.get\("notes"\)/);
  assert.match(source, /splitTextareaLines\(String\(formData\.get\("punchMaterials"\)/);
  assert.doesNotMatch(source, /arrivalAt|departureAt|formData\.get\("gps"\)|formData\.get\("transcript"\)/);
  assert.match(source, /visitId \? "PATCH" : "POST"/);
  // The saved id hands back for per-photo uploads and retries, and the
  // captureRequestKey covers a lost response.
  assert.match(source, /savedSiteVisitId/);
  assert.match(source, /captureRequestKey/);
  // Uploaded photos link to the visit, one request at a time.
  assert.match(readUploadSiteVisitPhotoActionSource(), /photoFileIds: \[persistedFileId\]/);
});
test("project-file storage mutations use the service-role admin client, not the user-token client", () => {
  // The project-files bucket is private and carries no Storage RLS policies
  // granting authenticated inserts/deletes (Dec 18, 2026 dogfooding: every
  // Documents upload failed with an RLS denial swallowed as "Something went
  // wrong"). Like settings assets, expense receipts, and the project-file
  // download proxy, mutations must go through createSupabaseAdminClient after
  // the API has authorized the session's project access.
  const source = readProjectsActionsSource();
  assert.match(source, /import \{ createSupabaseAdminClient \} from "@\/lib\/supabase\/admin";/);
  assert.doesNotMatch(source, /createClient as createSupabaseClient/);
  assert.doesNotMatch(source, /await createSupabaseClient\(\)/);
  for (const action of ["uploadSiteVisitPhotoAction", "uploadProjectDocumentAction", "deleteProjectFileAction"]) {
    assert.match(readActionSource(action), /createSupabaseAdminClient\(\)/, `${action} must use the admin storage client`);
  }
});

test("document upload requires crm.write before the privileged storage upload", () => {
  const source = readActionSource("uploadProjectDocumentAction");
  const gateIndex = source.indexOf('hasPermission(currentRole, "crm.write")');
  const uploadIndex = source.indexOf("supabase.storage.from(bucket).upload");
  assert.notEqual(gateIndex, -1, "expected crm.write gate");
  assert.ok(gateIndex < uploadIndex, "write permission must be proven before the admin Storage upload");
});

test("photo cleanup preserves the object when the metadata outcome is uncertain", () => {
  const source = readUploadSiteVisitPhotoActionSource();
  assert.match(source, /metadataOutcomeUncertain = true;/);
  assert.match(source, /metadataOutcomeUncertain = false;/);
  assert.match(source, /let preserveStorage = metadataOutcomeUncertain && !persistedFileId;/);
});
test("document upload accepts a multi-file selection and reports per-file results", () => {
  const source = readActionSource("uploadProjectDocumentAction");
  assert.match(source, /formData\.getAll\("file"\)/);
  assert.match(source, /runDocumentUploadBatch\(files/);
  assert.match(source, /uploadResults: results/);
  assert.match(source, /MAX_DOCUMENTS_PER_BATCH/);
});

test("document batch authorizes once before any file upload", () => {
  const source = readActionSource("uploadProjectDocumentAction");
  const authorizeIndex = source.indexOf("authorize: async () => {");
  const uploadOneIndex = source.indexOf("uploadOne: async (file) => {");
  assert.notEqual(authorizeIndex, -1, "expected batch authorize step");
  assert.notEqual(uploadOneIndex, -1, "expected per-file upload step");
  assert.ok(authorizeIndex < uploadOneIndex, "gates must run before the first file");
});
