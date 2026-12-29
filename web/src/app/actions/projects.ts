"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { apiFetch, ApiClientError, Estimate, getOrganizationSettings, ProjectFile } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
// Project-file Storage mutations go through the service-role admin client:
// the private project-files bucket carries no Storage RLS policies granting
// authenticated inserts/deletes, so the user-token client is denied outright
// (founder dogfooding, Dec 18, 2026: every Documents upload failed). Each
// action below authorizes first through the API (session + tenant-scoped
// project access) before touching Storage -- the same pattern settings
// assets, expense receipts, and the project-file download proxy already use.
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { buildStorageObjectUrl, isPublicStorageBucket, PROJECT_FILES_BUCKET } from "@/lib/storage";
import { buildProjectFilePath, isSafeProjectId } from "@/lib/projectFileStorage";
import { buildProjectIntentDestination, resolveNewProjectCreateIntent } from "@/lib/universal-create";
import {
  cleanupUploadedProjectFileAfterMetadataFailure,
  deleteAuthorizedProjectFileStorage,
} from "@/lib/projectFileStorageWorkflow";
import { hasPermission } from "@/domain";
import { FormActionState } from "./customers";
import { parseZonedDateTimeLocal } from "@/lib/site-visit-scheduling";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";
import {
  MAX_DOCUMENTS_PER_BATCH,
  runDocumentUploadBatch,
  summarizeDocumentUploadResults,
  type DocumentUploadResult,
} from "@/lib/project-document-upload-batch";
import {
  isAcceptedSiteVisitPhotoType,
  MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES,
} from "@/lib/site-visit-photo-upload";

// Bounded by the server-action request limit (web/next.config.ts
// bodySizeLimit 4.25mb, under the hosted function payload cap): the client
// sends one file per request, so each document must fit that request.
const MAX_DOCUMENT_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function createProjectAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const name = String(formData.get("name") ?? "").trim();
  const customerId = String(formData.get("customerId") ?? "").trim();
  const jobType = String(formData.get("jobType") ?? "").trim();
  const siteAddress = String(formData.get("siteAddress") ?? "").trim();
  const simpleScope = String(formData.get("simpleScope") ?? "").trim();
  const leadFacts = parseLeadOpportunityFacts(formData);
  const createIntent = resolveNewProjectCreateIntent(String(formData.get("intent") ?? ""));

  if (!name) return { error: "Project name is required." };
  if (!leadFacts.ok) return { error: leadFacts.error };

  let projectId = "";

  try {
    const project = await apiFetch<{ id: string }>("/api/v1/projects", {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({
        name,
        customerId: customerId || undefined,
        jobType: jobType || undefined,
        siteAddress: siteAddress || undefined,
        simpleScope: simpleScope || undefined,
        ...leadFacts.facts,
      }),
    });
    projectId = project.id;
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "createProjectAction", customerId: customerId || undefined }) };
  }

  revalidatePath("/projects");

  if (createIntent === "estimate") {
    let estimate: Estimate;
    try {
      estimate = await apiFetch<Estimate>("/api/v1/estimates", {
        method: "POST",
        token: token ?? undefined,
        body: JSON.stringify({ projectId }),
      });
    } catch (err) {
      logActionError(err, { action: "createProjectAction.estimateCreate", projectId }, { level: "warn", logDomainErrors: true });
      // The Project is already saved. A retry of this form would create a
      // duplicate, and the Estimate POST may have committed despite the error.
      redirect(`/projects/${projectId}?estimateStart=review`);
    }
    revalidatePath(`/projects/${projectId}`);
    redirect(`/projects/${projectId}/estimates/${estimate.id}`);
  }

  if (createIntent === "job") {
    revalidatePath(`/projects/${projectId}`);
    redirect(buildProjectIntentDestination(projectId, "job"));
  }

  if (createIntent === "task") {
    revalidatePath(`/projects/${projectId}`);
    redirect(buildProjectIntentDestination(projectId, "task"));
  }

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}`);
}

export async function updateProjectAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("projectId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const jobType = String(formData.get("jobType") ?? "").trim();
  const siteAddress = String(formData.get("siteAddress") ?? "").trim();
  const simpleScope = String(formData.get("simpleScope") ?? "").trim();
  // The picker submits customerId only when the selection changed (the form
  // carries the field solely on change). An untouched picker leaves the link
  // alone — a linked customer missing from the list is never silently
  // unlinked by an unrelated edit. An explicit "No customer linked" pick
  // submits "" and unlinks.
  const customerId = formData.has("customerId") ? String(formData.get("customerId") ?? "").trim() : undefined;
  // Lead opportunity facts ride along only when the form carries them
  // (Edit project); an empty field clears the recorded value.
  const leadFacts = parseLeadOpportunityFacts(formData, { clearEmpty: true });

  if (!name) return { error: "Project name is required." };
  if (!leadFacts.ok) return { error: leadFacts.error };

  try {
    await apiFetch(`/api/v1/projects/${id}`, {
      method: "PATCH",
      token: token ?? undefined,
      body: JSON.stringify({
        name,
        jobType: jobType || undefined,
        siteAddress: siteAddress || undefined,
        simpleScope: simpleScope || undefined,
        ...leadFacts.facts,
        ...(customerId !== undefined ? { customerId: customerId || null } : {}),
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "updateProjectAction", projectId: id }) };
  }

  revalidatePath(`/projects/${id}`);
  redirect(`/projects/${id}`);
}

// Editable project notes on Overview (the old read-only Notes tab).
// Writes the existing simpleScope field through the same PATCH endpoint
// Edit project uses — backend/data unchanged, crm.write enforced there.
export async function updateProjectNotesAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("projectId") ?? "");
  const simpleScope = String(formData.get("simpleScope") ?? "").trim();
  await apiFetch(`/api/v1/projects/${id}`, {
    method: "PATCH",
    token: token ?? "",
    body: JSON.stringify({ simpleScope }),
  });
  revalidatePath(`/projects/${id}`);
  redirect(`/projects/${id}?tab=overview#project-notes`);
}

export async function updateProjectStatusAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("projectId") ?? "");
  const status = String(formData.get("status") ?? "");

  // A rejected transition (409) or any API failure must land back on the
  // project page with a notice, never crash it ("This page couldn't load",
  // Dec 11, 2026). The notice copy is fixed per code on the page; raw API
  // messages are never echoed through the URL.
  let statusError: "transition" | "failed" | null = null;
  try {
    await apiFetch(`/api/v1/projects/${id}/status`, {
      method: "PATCH",
      token: token ?? undefined,
      body: JSON.stringify({ status }),
    });
  } catch (err) {
    // 409 is a domain rejection shown as a fixed notice; anything else is
    // unexpected and must leave a server record.
    logActionError(err, { action: "updateProjectStatusAction", projectId: id });
    statusError = err instanceof ApiClientError && err.status === 409 ? "transition" : "failed";
  }

  revalidatePath(`/projects/${id}`);
  redirect(statusError ? `/projects/${id}?statusError=${statusError}` : `/projects/${id}`);
}

type LeadOpportunityFacts = {
  budgetAmount?: number | null;
  timeline?: string | null;
  source?: string | null;
};

/**
 * Parses budget/timeline/source form fields. Fields absent from the form
 * are omitted (leave recorded values untouched); with `clearEmpty`, a
 * present-but-empty field clears the value (null). Budget accepts plain
 * numbers with optional $ and commas ("$12,500").
 */
function parseLeadOpportunityFacts(
  formData: FormData,
  options: { clearEmpty?: boolean } = {}
): { ok: true; facts: LeadOpportunityFacts } | { ok: false; error: string } {
  const facts: LeadOpportunityFacts = {};
  if (formData.has("budgetAmount")) {
    const raw = String(formData.get("budgetAmount") ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
    if (!raw) {
      if (options.clearEmpty) facts.budgetAmount = null;
    } else {
      const budgetAmount = Number(raw);
      if (!Number.isFinite(budgetAmount) || budgetAmount < 0) {
        return { ok: false, error: "Budget must be a non-negative amount." };
      }
      facts.budgetAmount = budgetAmount;
    }
  }
  for (const field of ["timeline", "source"] as const) {
    if (!formData.has(field)) continue;
    const value = String(formData.get(field) ?? "").trim();
    if (value) facts[field] = value;
    else if (options.clearEmpty) facts[field] = null;
  }
  return { ok: true, facts };
}

/** Opportunity-card save on the Lead overview (budget/timeline/source). */
export async function updateLeadOpportunityAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("projectId") ?? "");
  const leadFacts = parseLeadOpportunityFacts(formData, { clearEmpty: true });
  if (!leadFacts.ok) {
    redirect(`/projects/${id}?leadError=budget`);
  }
  let failed = false;
  try {
    await apiFetch(`/api/v1/projects/${id}`, {
      method: "PATCH",
      token: token ?? undefined,
      body: JSON.stringify(leadFacts.facts),
    });
  } catch (err) {
    logActionError(err, { action: "updateLeadOpportunityAction", projectId: id });
    failed = true;
  }
  revalidatePath(`/projects/${id}`);
  redirect(failed ? `/projects/${id}?leadError=failed` : `/projects/${id}?lead=opportunity-saved`);
}

/** Qualify Lead: stamps qualifiedAt server-side, refreshing opportunity facts. */
export async function qualifyLeadAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("projectId") ?? "");
  const leadFacts = parseLeadOpportunityFacts(formData, { clearEmpty: true });
  if (!leadFacts.ok) {
    redirect(`/projects/${id}?leadError=budget`);
  }
  let failed = false;
  try {
    await apiFetch(`/api/v1/projects/${id}/qualify`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify(leadFacts.facts),
    });
  } catch (err) {
    logActionError(err, { action: "qualifyLeadAction", projectId: id });
    failed = true;
  }
  revalidatePath(`/projects/${id}`);
  redirect(failed ? `/projects/${id}?leadError=failed` : `/projects/${id}?lead=qualified`);
}

export async function createEstimateAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");

  const estimate = await apiFetch<Estimate>("/api/v1/estimates", {
    method: "POST",
    token: token ?? undefined,
    body: JSON.stringify({ projectId }),
  });

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}/estimates/${estimate.id}`);
}

export async function duplicateEstimateAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const estimateId = String(formData.get("estimateId") ?? "");

  const estimate = await apiFetch<Estimate>(`/api/v1/estimates/${estimateId}/duplicate`, {
    method: "POST",
    token: token ?? undefined,
  });

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}/estimates/${estimate.id}`);
}

async function organizationTimeZone(token: string): Promise<string> {
  const settings = await getOrganizationSettings(token);
  return settings.settings.timezone || "America/Indiana/Indianapolis";
}

function parseFutureSiteVisitTime(value: string, timeZone: string): { iso: string } | { error: string } {
  const iso = parseZonedDateTimeLocal(value, timeZone);
  if (!iso) return { error: `Enter a valid site visit date and time in ${timeZone}.` };
  if (Date.parse(iso) <= Date.now()) return { error: "Choose a future date and time for the site visit." };
  return { iso };
}

export async function scheduleSiteVisitAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  if (!token) return { error: "Authentication is required." };
  const projectId = String(formData.get("projectId") ?? "");
  const jobId = String(formData.get("jobId") ?? "").trim();
  const scheduledAtLocal = String(formData.get("scheduledAt") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  if (!projectId) return { error: "Project is required." };
  if (!scheduledAtLocal) return { error: "Choose a date and time for the site visit." };

  try {
    const timeZone = await organizationTimeZone(token);
    const parsed = parseFutureSiteVisitTime(scheduledAtLocal, timeZone);
    if ("error" in parsed) return parsed;
    await apiFetch(`/api/v1/projects/${projectId}/site-visits`, {
      method: "POST",
      token,
      body: JSON.stringify({
        jobId: jobId || undefined,
        scheduledAt: parsed.iso,
        notes: notes || undefined,
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "scheduleSiteVisitAction", projectId }, { fallbackMessage: "Could not schedule the site visit." }) };
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/intake`);
  // Preserve the linked Job: dropping it makes intake select the earliest
  // scheduled visit project-wide, so Finish Visit could capture another
  // Job's appointment.
  redirect(jobId ? `/projects/${projectId}/intake?job=${encodeURIComponent(jobId)}` : `/projects/${projectId}/intake`);
}

export async function rescheduleSiteVisitAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  if (!token) return { error: "Authentication is required." };
  const projectId = String(formData.get("projectId") ?? "");
  const siteVisitId = String(formData.get("siteVisitId") ?? "");
  const jobId = String(formData.get("jobId") ?? "").trim();
  const scheduledAtLocal = String(formData.get("scheduledAt") ?? "").trim();
  const returnTo = String(formData.get("returnTo") ?? "");
  if (!projectId || !siteVisitId) return { error: "Site visit is required." };
  if (!scheduledAtLocal) return { error: "Choose a date and time for the site visit." };

  try {
    const timeZone = await organizationTimeZone(token);
    const parsed = parseFutureSiteVisitTime(scheduledAtLocal, timeZone);
    if ("error" in parsed) return parsed;
    await apiFetch(`/api/v1/projects/${projectId}/site-visits/${siteVisitId}`, {
      method: "PATCH",
      token,
      body: JSON.stringify({ scheduledAt: parsed.iso }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "rescheduleSiteVisitAction", projectId, siteVisitId }, { fallbackMessage: "Could not reschedule the site visit." }) };
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/intake`);
  redirect(
    returnTo === "intake"
      ? jobId
        ? `/projects/${projectId}/intake?job=${encodeURIComponent(jobId)}`
        : `/projects/${projectId}/intake`
      : `/projects/${projectId}?tab=site-visits`
  );
}

/**
 * Save the visit itself (notes only, no photos, no redirect). Photos upload
 * afterwards, one bounded request per photo via uploadSiteVisitPhotoAction:
 * the server-action body limit is 4.25MB (web/next.config.ts), so the old
 * single-FormData promise of 4 photos x 6MB was rejected before validation
 * could run (whole-app audit Dec 27, 2026, finding 1). The form navigates
 * once every photo has landed; a photo failure keeps the saved visit and
 * retries only the failed photos against it.
 */
export async function saveSiteVisitAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  if (!token) return { error: "Authentication is required." };
  const projectId = String(formData.get("projectId") ?? "");
  const jobId = String(formData.get("jobId") ?? "").trim();
  // One id covers every reuse path: completing the scheduled visit, editing
  // the latest captured visit, and retrying after a photo failure (the form
  // feeds back savedSiteVisitId). scheduledVisitId is the legacy field name.
  const visitId =
    String(formData.get("visitId") ?? "").trim() ||
    String(formData.get("scheduledVisitId") ?? "").trim();
  const captureRequestKey = String(formData.get("captureRequestKey") ?? "").trim();
  // Simplified capture (Billy, Dec 27 2026): exactly two note boxes. Scope
  // notes are the visit `notes` the intake analysis reads; punch/materials
  // lines land in detailsJson.punchList. Everything the old form collected
  // beyond that (arrival/departure, GPS, transcript, customer/safety notes,
  // measurements) stays stored/readable on existing records — the backend
  // merges detailsJson/measurementsJson, so omitting them erases nothing.
  const notes = String(formData.get("notes") ?? "").trim();
  const punchList = splitTextareaLines(String(formData.get("punchMaterials") ?? ""));

  // Defense in depth: photos must never ride this request again. A stale
  // client bundling them gets a named error, not a body-limit rejection
  // that also loses the notes.
  const bundledPhotos = formData
    .getAll("photos")
    .filter((entry): entry is File => entry instanceof File)
    .filter((file) => file.size > 0);
  if (bundledPhotos.length > 0) {
    return { error: "Photos upload one at a time after the visit saves. Refresh the page and finish the visit again." };
  }
  if (!isSafeProjectId(projectId) || (visitId && !isSafeProjectId(visitId))) {
    return { error: "Invalid project or site visit." };
  }

  let savedSiteVisitId: string;
  try {
    const savedVisit = await apiFetch<{ id: string }>(
      visitId
        ? `/api/v1/projects/${projectId}/site-visits/${visitId}`
        : `/api/v1/projects/${projectId}/site-visits`,
      {
        method: visitId ? "PATCH" : "POST",
        token,
        body: JSON.stringify({
          jobId: jobId || undefined,
          // Finish Visit is an explicit completion, even notes/photos only;
          // the backend must not require optional arrival/transcript fields.
          complete: true,
          // Always send notes (even empty): omitting it would leave schedule
          // prep notes standing in as scope notes. The backend preserves
          // those prep notes in detailsJson.prepNotes on completion.
          notes,
          detailsJson: {
            punchList,
            // The combined box is prefilled with punch + legacy materials
            // lines; clearing materialsNeeded on save keeps one list
            // instead of duplicating the materials lines in both places.
            materialsNeeded: [],
            ...(captureRequestKey ? { captureRequestKey } : {}),
          },
        }),
      }
    );
    savedSiteVisitId = savedVisit.id;
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "saveSiteVisitAction", projectId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/dashboard");
  revalidatePath("/dispatch");
  revalidatePath("/field");
  return { savedSiteVisitId };
}

export type SiteVisitPhotoUploadState =
  | { error?: string; uploadedFileId?: string }
  | undefined;

/**
 * Upload ONE site-visit photo (already downscaled by the client) and link
 * it to the saved visit. Exactly one file per request keeps every request
 * under the 4.25MB server-action body limit; the form runs these
 * sequentially and reports a result per photo, so a failure keeps the
 * visit and the photos that already landed (no all-or-nothing rollback).
 */
export async function uploadSiteVisitPhotoAction(
  _prev: SiteVisitPhotoUploadState,
  formData: FormData,
): Promise<SiteVisitPhotoUploadState> {
  const token = await getSessionToken();
  if (!token) return { error: "Authentication is required." };
  const projectId = String(formData.get("projectId") ?? "");
  const siteVisitId = String(formData.get("siteVisitId") ?? "").trim();
  const photos = formData
    .getAll("photo")
    .filter((entry): entry is File => entry instanceof File)
    .filter((file) => file.size > 0);

  if (!isSafeProjectId(projectId) || !isSafeProjectId(siteVisitId)) {
    return { error: "Invalid project or site visit." };
  }
  if (photos.length !== 1) {
    return { error: "Upload one photo per request." };
  }
  const file = photos[0];
  if (!isAcceptedSiteVisitPhotoType(file.type)) {
    return { error: "Project photo uploads must be image files (JPEG, PNG, WebP, or HEIC)." };
  }
  if (file.size > MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES) {
    return { error: "Each photo must be 4MB or smaller after resizing." };
  }

  const bucket = PROJECT_FILES_BUCKET;
  let storagePath: string | undefined;
  let persistedFileId: string | undefined;
  // True once the metadata POST is attempted: its outcome may be unknown
  // (committed, response lost), so the object must be preserved rather
  // than deleted from under committed metadata.
  let metadataOutcomeUncertain = false;

  try {
    // Authorize BEFORE the privileged (service-role) Storage upload, the
    // same gates the Documents uploader proves: tenant-scoped project
    // visibility, crm.write, and that this visit belongs to this project.
    await apiFetch<ProjectFile[]>(`/api/v1/projects/${projectId}/files`, { token });
    const { currentRole } = await getOrganizationSettings(token);
    if (!hasPermission(currentRole, "crm.write")) {
      return { error: "You do not have permission to upload project photos." };
    }
    const visits = await apiFetch<Array<{ id: string }>>(
      `/api/v1/projects/${projectId}/site-visits`,
      { token },
    );
    if (!visits.some((visit) => visit.id === siteVisitId)) {
      return { error: "That site visit was not found on this project." };
    }

    const supabase = createSupabaseAdminClient();
    storagePath = buildProjectFilePath(projectId, file.name);
    const fileBuffer = await file.arrayBuffer();
    const { error: uploadError } = await supabase.storage.from(bucket).upload(storagePath, fileBuffer, {
      contentType: file.type || undefined,
      upsert: false,
    });
    if (uploadError) {
      throw new Error(uploadError.message);
    }

    const fileUrl = buildStorageObjectUrl(bucket, storagePath, isPublicStorageBucket());
    metadataOutcomeUncertain = true;
    const persistedFile = await apiFetch<ProjectFile>(`/api/v1/projects/${projectId}/files`, {
      method: "POST",
      token,
      body: JSON.stringify({
        fileType: "photo",
        fileUrl,
        fileName: file.name,
        storagePath,
      }),
    });
    metadataOutcomeUncertain = false;
    persistedFileId = persistedFile.id;

    // Link the photo to this visit (detailsJson.photoFileIds, union-merged
    // server-side) so "photos from this visit" is answerable. If linking
    // fails, compensation below removes just this photo; photos already
    // linked by earlier requests stay linked.
    await apiFetch(`/api/v1/projects/${projectId}/site-visits/${siteVisitId}`, {
      method: "PATCH",
      token,
      body: JSON.stringify({
        detailsJson: { photoFileIds: [persistedFileId] },
      }),
    });
  } catch (err) {
    // Compensate this photo only: metadata first, then its storage object.
    // If metadata deletion fails, preserve the object (deleting it would
    // leave committed metadata pointing at missing bytes).
    let preserveStorage = metadataOutcomeUncertain && !persistedFileId;
    if (persistedFileId) {
      try {
        await apiFetch(`/api/v1/projects/${projectId}/files/${persistedFileId}`, {
          method: "DELETE",
          token,
        });
      } catch (deleteErr) {
        logActionError(deleteErr, { action: "uploadSiteVisitPhotoAction.persistedPhotoDelete", projectId, fileId: persistedFileId }, { level: "warn", logDomainErrors: true });
        preserveStorage = true;
      }
    }
    if (storagePath && !preserveStorage) {
      try {
        const supabase = createSupabaseAdminClient();
        // remove() resolves with { error } instead of throwing: check it,
        // or a failed cleanup orphans the object invisibly.
        const { error: removeError } = await supabase.storage.from(bucket).remove([storagePath]);
        if (removeError) {
          console.error("uploadSiteVisitPhotoAction: photo cleanup remove failed", removeError);
        }
      } catch (cleanupError) {
        // Cleanup is best-effort and must never mask the original error.
        console.error("uploadSiteVisitPhotoAction: photo cleanup failed", cleanupError);
      }
    }
    return { error: actionErrorMessage(err, { action: "uploadSiteVisitPhotoAction", projectId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/intake`);
  return { uploadedFileId: persistedFileId };
}

export type ProjectDocumentUploadState =
  | {
      error?: string;
      uploadMessage?: string;
      uploadResults?: DocumentUploadResult[];
    }
  | undefined;

export async function uploadProjectDocumentAction(
  _prev: ProjectDocumentUploadState,
  formData: FormData,
): Promise<ProjectDocumentUploadState> {
  const token = await getSessionToken();
  if (!token) return { error: "Authentication is required." };
  const projectId = String(formData.get("projectId") ?? "");
  const fileType = String(formData.get("fileType") ?? "document").trim();
  // One selection may carry several files under the same field name; a
  // single-file selection is just a batch of one.
  const files = formData.getAll("file").filter((entry): entry is File => entry instanceof File);

  if (!isSafeProjectId(projectId)) {
    return { error: "Invalid project." };
  }

  if (files.length === 0 || files.every((file) => file.size === 0)) {
    return { error: "Select at least one file to upload." };
  }

  if (files.length > MAX_DOCUMENTS_PER_BATCH) {
    return { error: `Select ${MAX_DOCUMENTS_PER_BATCH} or fewer files at a time.` };
  }

  const bucket = PROJECT_FILES_BUCKET;

  let results: DocumentUploadResult[];
  try {
    results = await runDocumentUploadBatch(files, {
      authorize: async () => {
        await apiFetch<ProjectFile[]>(`/api/v1/projects/${projectId}/files`, { token });

        // The list preflight above proves only crm.read. The Storage upload
        // below is privileged (service-role), so require the same crm.write
        // permission the metadata POST enforces BEFORE creating any object --
        // otherwise a read-only role could repeatedly orphan objects the
        // cleanup helper deliberately preserves on ambiguous metadata
        // failure. The batch authorizes once, before the first file, so
        // every file in the batch sits behind the same gates as a
        // single-file upload.
        const { currentRole } = await getOrganizationSettings(token);
        if (!hasPermission(currentRole, "crm.write")) {
          throw new Error("You do not have permission to upload project documents.");
        }
      },
      uploadOne: async (file) => {
        if (file.size === 0) {
          throw new Error("This file is empty.");
        }
        if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
          throw new Error("Each document must be 4MB or smaller.");
        }

        const storagePath = buildProjectFilePath(projectId, file.name);
        let storageUploaded = false;
        try {
          const supabase = createSupabaseAdminClient();
          const fileBuffer = await file.arrayBuffer();
          const { error: uploadError } = await supabase.storage.from(bucket).upload(storagePath, fileBuffer, {
            contentType: file.type || undefined,
            upsert: false,
          });

          if (uploadError) {
            throw new Error(uploadError.message);
          }
          storageUploaded = true;

          const fileUrl = buildStorageObjectUrl(bucket, storagePath, isPublicStorageBucket());
          await apiFetch(`/api/v1/projects/${projectId}/files`, {
            method: "POST",
            token,
            body: JSON.stringify({
              fileType,
              fileUrl,
              fileName: file.name,
              storagePath,
            }),
          });
        } catch (err) {
          if (storageUploaded) {
            try {
              await cleanupUploadedProjectFileAfterMetadataFailure({
                projectId,
                storagePath,
                listProjectFiles: () => apiFetch<ProjectFile[]>(`/api/v1/projects/${projectId}/files`, { token }),
                removeStorage: async (path) => {
                  const supabase = createSupabaseAdminClient();
                  const { error: cleanupError } = await supabase.storage.from(bucket).remove([path]);
                  if (cleanupError) throw new Error(cleanupError.message);
                },
              });
            } catch (cleanupError) {
              console.error("uploadProjectDocumentAction: confirmed-orphan storage cleanup failed", cleanupError);
            }
          }
          throw err;
        }
      },
      describeError: (err) =>
        err instanceof Error &&
        (err.message === "This file is empty." || err.message === "Each document must be 4MB or smaller.")
          ? err.message
          : actionErrorMessage(err, { action: "uploadProjectDocumentAction", projectId }),
    });
  } catch (err) {
    // Authorization (session project visibility / crm.write) failed before
    // any file was touched, or the batch itself could not run.
    return {
      error:
        err instanceof Error && err.message === "You do not have permission to upload project documents."
          ? err.message
          : actionErrorMessage(err, { action: "uploadProjectDocumentAction", projectId }),
    };
  }

  const summary = summarizeDocumentUploadResults(results);
  if (summary.uploaded > 0) {
    revalidatePath(`/projects/${projectId}`);
  }
  return {
    ...(summary.failed > 0 ? { error: summary.message } : {}),
    uploadMessage: summary.message,
    uploadResults: results,
  };
}

export async function createProjectTaskAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const assignedTo = String(formData.get("assignedTo") ?? "").trim();
  const dueDate = String(formData.get("dueDate") ?? "").trim();
  const priority = String(formData.get("priority") ?? "medium").trim();
  const notes = String(formData.get("notes") ?? "").trim();

  if (!title) return { error: "Task title is required." };

  try {
    await apiFetch(`/api/v1/projects/${projectId}/tasks`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({
        title,
        jobId: String(formData.get("jobId") ?? "").trim() || undefined,
        assignedUserId: String(formData.get("assignedUserId") ?? "").trim() || undefined,
        assignedTo: assignedTo || undefined,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
        priority,
        notes: notes || undefined,
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "createProjectTaskAction", projectId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=tasks`);
}

export async function updateProjectTaskStatusAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const taskId = String(formData.get("taskId") ?? "");
  const status = String(formData.get("status") ?? "");

  await apiFetch(`/api/v1/projects/${projectId}/tasks/${taskId}`, {
    method: "PATCH",
    token: token ?? undefined,
    body: JSON.stringify({ status }),
  });

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=tasks`);
}

export async function deleteProjectTaskAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const taskId = String(formData.get("taskId") ?? "");

  await apiFetch(`/api/v1/projects/${projectId}/tasks/${taskId}`, {
    method: "DELETE",
    token: token ?? undefined,
  });

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=tasks`);
}

export async function createChangeOrderAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const estimateId = String(formData.get("estimateId") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const scheduleImpactDays = String(formData.get("scheduleImpactDays") ?? "").trim();
  const amount = String(formData.get("amount") ?? "").trim();

  if (!description) return { error: "Change order description is required." };
  if (amount && !Number.isFinite(Number(amount))) {
    return { error: "Amount must be a number. Use a negative amount for a credit change order." };
  }

  try {
    await apiFetch(`/api/v1/change-orders`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({
        projectId,
        estimateId: estimateId || undefined,
        description,
        scheduleImpactDays: scheduleImpactDays ? Number(scheduleImpactDays) : undefined,
        amount: amount ? Number(amount) : undefined,
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "createChangeOrderAction", projectId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=change-orders`);
}

export async function addChangeOrderLineItemAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const changeOrderId = String(formData.get("changeOrderId") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "").trim();
  const unitCost = String(formData.get("unitCost") ?? "").trim();

  if (!description || !quantity || !unitCost) {
    return { error: "Description, quantity, and unit cost are required." };
  }

  try {
    await apiFetch(`/api/v1/change-orders/${changeOrderId}/line-items`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({
        description,
        quantity: Number(quantity),
        unitCost: Number(unitCost),
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "addChangeOrderLineItemAction", projectId, changeOrderId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=change-orders`);
}

export async function approveChangeOrderAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const changeOrderId = String(formData.get("changeOrderId") ?? "");

  await apiFetch(`/api/v1/change-orders/${changeOrderId}/approve`, {
    method: "POST",
    token: token ?? undefined,
  });

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=change-orders`);
}

export async function rejectChangeOrderAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const changeOrderId = String(formData.get("changeOrderId") ?? "");

  await apiFetch(`/api/v1/change-orders/${changeOrderId}/reject`, {
    method: "POST",
    token: token ?? undefined,
  });

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?tab=change-orders`);
}

export async function deleteProjectFileAction(
  formData: FormData,
): Promise<{ cleanupFailed: true } | void> {
  const token = await getSessionToken();
  if (!token) throw new Error("Authentication is required.");
  const projectId = String(formData.get("projectId") ?? "");
  const fileId = String(formData.get("fileId") ?? "");
  // Allowlisted return destination only: the Documents tab asks to land
  // back on itself; every other caller (photo panel) keeps the intake
  // redirect. The submitted value is never used as a URL.
  const returnToDocuments = String(formData.get("returnTo") ?? "") === "documents";
  const bucket = PROJECT_FILES_BUCKET;

  if (!isSafeProjectId(projectId) || !isSafeProjectId(fileId)) {
    throw new Error("Invalid project file reference.");
  }

  let deleteResult;
  try {
    deleteResult = await deleteAuthorizedProjectFileStorage({
      projectId,
      fileId,
      listProjectFiles: () => apiFetch<ProjectFile[]>(`/api/v1/projects/${projectId}/files`, { token }),
      deleteMetadata: () =>
        apiFetch(`/api/v1/projects/${projectId}/files/${fileId}`, {
          method: "DELETE",
          token,
        }),
      removeStorage: async (storagePath) => {
        const supabase = createSupabaseAdminClient();
        const { error: removeError } = await supabase.storage.from(bucket).remove([storagePath]);
        if (removeError) throw new Error(removeError.message);
      },
    });
  } catch (err) {
    throw err;
  }

  if (deleteResult.reason === "unexpected-path") {
    console.warn("deleteProjectFileAction: refused to remove unexpected storage path", { fileId });
  }
  if (deleteResult.reason === "cleanup-failed") {
    // Partial deletion: metadata is gone, the storage object remains for
    // orphan reconciliation. Report it distinctly (Documents caller shows
    // cleanup guidance; retrying delete cannot finish cleanup).
    console.warn("deleteProjectFileAction: metadata deleted, storage cleanup failed", { fileId });
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/intake`);
    if (returnToDocuments) return { cleanupFailed: true };
    // Photo callers land back on intake; carry the partial-deletion
    // notice there instead of hiding the cleanup failure. Retrying the
    // delete cannot help — the metadata is already gone.
    redirect(`/projects/${projectId}/intake?cleanupFailed=1`);
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/intake`);
  redirect(returnToDocuments ? `/projects/${projectId}?tab=documents` : `/projects/${projectId}/intake`);
}

function splitTextareaLines(value: string) {
  return value
    .split("\n")
    .map((entry) => entry.trim())
    .filter(Boolean);
}


export async function assignProjectTaskAction(_previous: { error?: string; saved?: boolean }, form: FormData): Promise<{ error?: string; saved?: boolean }> {
  const token = await getSessionToken();
  if (!token) return { error: "Sign in before assigning a task." };
  const projectId = String(form.get("projectId") ?? ""), taskId = String(form.get("taskId") ?? "");
  const jobId = String(form.get("jobId") ?? "").trim() || null;
  const assignedUserId = String(form.get("assignedUserId") ?? "").trim() || null;
  const expectedUpdatedAt = String(form.get("expectedUpdatedAt") ?? "");
  if (!Number.isFinite(Date.parse(expectedUpdatedAt))) return { error: "Task revision is unavailable. Refresh before assigning." };
  try {
    const result = await apiFetch<{ id: string; projectId: string; jobId: string | null; assignedUserId: string | null }>(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`, {
      token, method: "PATCH", body: JSON.stringify({ jobId, assignedUserId, expectedUpdatedAt }),
    });
    if (result.id !== taskId || result.projectId !== projectId || result.jobId !== jobId || result.assignedUserId !== assignedUserId) return { error: "Assignment could not be confirmed. Refresh the source before trying again." };
  } catch (error) { return { error: actionErrorMessage(error, { action: "assignProjectTaskAction", projectId, taskId }, { fallbackMessage: "Assignment failed. Refresh before trying again." }) }; }
  for (const path of [`/projects/${projectId}`, "/dashboard", "/dashboard/work", "/dashboard/needs-you", "/field"]) revalidatePath(path);
  return { saved: true };
}

/**
 * In-app project message send (staff side, dark behind
 * PROJECT_MESSAGING_ENABLED — the API 404s while off). Redirects back
 * to the Project with a fixed notice code; the raw API message is
 * never echoed.
 */
export async function sendProjectMessageAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("projectId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!id || !body) redirect(`/projects/${id}?messageError=empty`);
  let failed = false;
  try {
    await apiFetch(`/api/v1/projects/${id}/messages`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ body }),
    });
  } catch (err) {
    logActionError(err, { action: "sendProjectMessageAction", projectId: id });
    failed = true;
  }
  revalidatePath(`/projects/${id}`);
  redirect(failed ? `/projects/${id}?messageError=failed` : `/projects/${id}?message=sent`);
}
