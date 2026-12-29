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

function readCreateSiteVisitActionSource(): string {
  return readActionSource("createSiteVisitAction");
}

test("storage-mutating project actions require a server-side session before side effects", () => {
  for (const action of ["createSiteVisitAction", "uploadProjectDocumentAction", "deleteProjectFileAction"]) {
    const actionSource = readActionSource(action);
    assert.match(actionSource, /const token = await getSessionToken\(\);/);
    assert.match(actionSource, /if \(!token\)/);
    assert.ok(actionSource.indexOf("if (!token)") < actionSource.indexOf("storage"), `${action} must guard before storage access`);
  }
});

test("Site Visit action forwards optional Job context and preserves it after save", () => {
  const source = readCreateSiteVisitActionSource();

  assert.match(source, /const jobId = String\(formData\.get\("jobId"\) \?\? ""\)\.trim\(\)/);
  assert.match(source, /jobId: jobId \|\| undefined/);
  assert.match(source, /revalidatePath\("\/dashboard"\)/);
  assert.match(source, /revalidatePath\("\/dispatch"\)/);
  assert.match(source, /revalidatePath\("\/field"\)/);
  assert.match(source, /redirect\(jobId \? \`\/projects\/\$\{projectId\}\/intake\?job=\$\{encodeURIComponent\(jobId\)\}\`/);
});

test("site-photo intake tracks persisted metadata ids so partial writes can be compensated", () => {
  const source = readCreateSiteVisitActionSource();

  assert.match(source, /const persistedPhotoFiles: Array<\{ id: string; path: string \}> = \[\]/);
  assert.match(source, /apiFetch<ProjectFile>\(`\/api\/v1\/projects\/\$\{projectId\}\/files`/);
  assert.match(source, /persistedPhotoFiles\.push\(\{ id: persistedFile\.id, path: entry\.path \}\)/);
});

test("site-photo intake deletes persisted metadata before removing its storage object", () => {
  const source = readCreateSiteVisitActionSource();
  const catchIndex = source.indexOf("} catch (err) {", source.indexOf("persistedPhotoFiles.push"));
  assert.notEqual(catchIndex, -1, "expected a failure compensation block");

  const catchSource = source.slice(catchIndex);
  const metadataDeleteIndex = catchSource.indexOf("method: \"DELETE\"");
  const storageRemoveIndex = catchSource.indexOf("supabase.storage.from(bucket).remove");

  assert.notEqual(metadataDeleteIndex, -1, "expected metadata compensation delete");
  assert.notEqual(storageRemoveIndex, -1, "expected storage cleanup");
  assert.ok(metadataDeleteIndex < storageRemoveIndex, "metadata must be compensated before its storage object is removed");
});

test("site-photo intake preserves storage when metadata compensation fails", () => {
  const source = readCreateSiteVisitActionSource();
  assert.match(source, /storagePathsToRemove\.delete\(persistedFile\.path\)/);
});

test("cleanup failures cannot replace the original intake error", () => {
  const source = readCreateSiteVisitActionSource();
  const catchIndex = source.indexOf("} catch (err) {", source.indexOf("persistedPhotoFiles.push"));
  const catchSource = source.slice(catchIndex);

  assert.match(catchSource, /try \{[\s\S]*const \{ error: removeError \} = await supabase\.storage\.from\(bucket\)\.remove\(\[\.\.\.storagePathsToRemove\]\)[\s\S]*\} catch \(cleanupError\) \{/);
  // The original error is preserved verbatim in the returned message; when
  // the visit already saved, its id rides along so the retry reuses it.
  assert.match(catchSource, /const message = actionErrorMessage\(err, \{ action: "createSiteVisitAction", projectId \}\)/);
  assert.match(catchSource, /savedSiteVisitId,/);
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
  assert.match(readCreateSiteVisitActionSource(), /complete: true/);
});

test("simplified capture sends two note boxes and reuses the visit on photo-failure retry", () => {
  const source = readCreateSiteVisitActionSource();
  // Exactly two note boxes: scope notes + punch/materials. Arrival/departure
  // and the other cut fields are no longer parsed or sent (stored values
  // stay readable; the backend merges detailsJson).
  assert.match(source, /formData\.get\("notes"\)/);
  assert.match(source, /splitTextareaLines\(String\(formData\.get\("punchMaterials"\)/);
  assert.doesNotMatch(source, /arrivalAt|departureAt|formData\.get\("gps"\)|formData\.get\("transcript"\)/);
  assert.match(source, /visitId \? "PATCH" : "POST"/);
  // Photo failure after the visit saved hands the id back for reuse, and
  // the captureRequestKey covers a lost response.
  assert.match(source, /savedSiteVisitId/);
  assert.match(source, /captureRequestKey/);
  assert.match(source, /won’t create a duplicate/);
  // Uploaded photos link to the visit.
  assert.match(source, /photoFileIds: persistedPhotoFiles\.map/);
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
  for (const action of ["createSiteVisitAction", "uploadProjectDocumentAction", "deleteProjectFileAction"]) {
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

test("intake cleanup preserves photos whose metadata outcome is uncertain", () => {
  const source = readCreateSiteVisitActionSource();
  assert.match(source, /uncertainMetadataPaths\.add\(entry\.path\)/);
  assert.match(source, /uncertainMetadataPaths\.delete\(entry\.path\)/);
  assert.match(source, /filter\(\(path\) => !uncertainMetadataPaths\.has\(path\)\)/);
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
