"use server";

/**
 * Field offline photo flush + office-review decisions (dark,
 * 2026-12-30). One queued photo per request: authorize through the
 * API, upload bytes to the private project-files bucket via the
 * service-role client (same pattern as uploadSiteVisitPhotoAction),
 * then post the receipt to the backend dedupe authority. The content
 * hash is recomputed here from the actual bytes — the client's hash
 * is never trusted. Gate off = the backend 404s and the device keeps
 * the photo queued/parked; nothing is dropped.
 */
import { createHash } from "crypto";
import { revalidatePath } from "next/cache";
import { apiFetch, ApiClientError, getOrganizationSettings } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { logActionError } from "@/lib/action-errors";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { buildStorageObjectUrl, isPublicStorageBucket, PROJECT_FILES_BUCKET } from "@/lib/storage";
import { buildProjectFilePath, isSafeProjectId } from "@/lib/projectFileStorage";
import { isFieldTargetEnabled } from "@/lib/field-target-config";
import {
  isAcceptedSiteVisitPhotoType,
  MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES,
} from "@/lib/site-visit-photo-upload";

export type FieldPhotoFlushResult =
  | { verdict: "accepted"; projectFileId: string | null; deduped: boolean }
  | { verdict: "deferred"; message: string }
  | { verdict: "parked"; message: string }
  | { verdict: "content-conflict"; message: string }
  | { verdict: "auth-expired"; message: string }
  | { verdict: "transport-failed"; message: string };

interface FieldSyncReceiptResponse {
  projectFileId: string | null;
  status: string;
  parkedReason: string | null;
  deduped: boolean;
  verdict: string;
}

async function removeUploadedObject(storagePath: string): Promise<void> {
  try {
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.storage.from(PROJECT_FILES_BUCKET).remove([storagePath]);
    if (error) console.error("field-sync flush: duplicate object cleanup failed", error);
  } catch (error) {
    console.error("field-sync flush: duplicate object cleanup failed", error);
  }
}

export async function flushFieldPhotoAction(formData: FormData): Promise<FieldPhotoFlushResult> {
  if (!isFieldTargetEnabled()) {
    return { verdict: "deferred", message: "Field sync is not enabled yet. This photo stays saved on this phone." };
  }
  const token = await getSessionToken();
  if (!token) {
    return {
      verdict: "auth-expired",
      message: "Sign in again to finish sending. Nothing was sent under another account.",
    };
  }
  // The queued photo belongs to the account that captured it. If the
  // session changed since queueing, halt instead of sending another
  // account's evidence under this sign-in.
  const queuedByUserId = String(formData.get("queuedByUserId") ?? "").trim();
  if (queuedByUserId) {
    const settings = await getOrganizationSettings(token).catch((err) => {
      logActionError(err, { action: "flushFieldPhotoAction.identity" });
      return null;
    });
    if (!settings?.currentUserId || settings.currentUserId !== queuedByUserId) {
      return {
        verdict: "auth-expired",
        message: "Sign in again to finish sending. Nothing was sent under another account.",
      };
    }
  }
  const projectId = String(formData.get("projectId") ?? "");
  const jobId = String(formData.get("jobId") ?? "").trim();
  const clientMutationId = String(formData.get("clientMutationId") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim().slice(0, 300) || "Field photo";
  const queuedAt = String(formData.get("queuedAt") ?? "").trim();
  const photos = formData
    .getAll("photo")
    .filter((entry): entry is File => entry instanceof File)
    .filter((file) => file.size > 0);

  if (!isSafeProjectId(projectId) || (jobId && !isSafeProjectId(jobId))) {
    return { verdict: "content-conflict", message: "That saved photo names a record that is not valid. Review it before resending." };
  }
  if (!/^[0-9a-f-]{36}$/i.test(clientMutationId) || Number.isNaN(Date.parse(queuedAt))) {
    return { verdict: "content-conflict", message: "That saved photo is missing its queue identity. Review it before resending." };
  }
  if (photos.length !== 1) {
    return { verdict: "transport-failed", message: "Send one photo per request." };
  }
  const file = photos[0];
  if (!isAcceptedSiteVisitPhotoType(file.type) || file.size > MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES) {
    return { verdict: "content-conflict", message: "That saved photo is not an accepted image within the size cap. Review it before resending." };
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const contentHash = createHash("sha256").update(bytes).digest("hex");
  const storagePath = buildProjectFilePath(projectId, file.name);
  let receiptAttempted = false;

  try {
    // Authorize BEFORE the privileged Storage upload: tenant-scoped
    // project visibility through the API (the receipt endpoint then
    // re-verifies org, job, and technician assignment).
    await apiFetch(`/api/v1/projects/${projectId}/files`, { token });

    const supabase = createSupabaseAdminClient();
    const { error: uploadError } = await supabase.storage
      .from(PROJECT_FILES_BUCKET)
      .upload(storagePath, bytes, { contentType: file.type || undefined, upsert: false });
    if (uploadError) throw new Error(uploadError.message);

    receiptAttempted = true;
    const receipt = await apiFetch<FieldSyncReceiptResponse>("/api/v1/field-sync/photos", {
      method: "POST",
      token,
      body: JSON.stringify({
        clientMutationId,
        projectId,
        ...(jobId ? { jobId } : {}),
        label,
        contentHash,
        byteSize: file.size,
        mimeType: file.type,
        fileName: file.name,
        fileUrl: buildStorageObjectUrl(PROJECT_FILES_BUCKET, storagePath, isPublicStorageBucket()),
        storagePath,
        queuedAt: new Date(queuedAt).toISOString(),
      }),
    });

    if (receipt.deduped) {
      // The office already has this exact photo; the object uploaded
      // for this replay is a duplicate and is removed. The recorded
      // photo is untouched.
      await removeUploadedObject(storagePath);
    }
    revalidatePath("/field");
    revalidatePath(`/projects/${projectId}`);
    if (receipt.verdict === "parked") {
      return {
        verdict: "parked",
        message: receipt.parkedReason ?? "The office record changed while you were offline. This photo is preserved for office review.",
      };
    }
    if (receipt.verdict === "discarded") {
      return { verdict: "parked", message: "The office reviewed and discarded this photo. It stays saved on this phone until you discard it." };
    }
    return {
      verdict: "accepted",
      projectFileId: receipt.projectFileId,
      deduped: receipt.deduped,
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 409) {
      await removeUploadedObject(storagePath);
      return { verdict: "content-conflict", message: err.message };
    }
    if (err instanceof ApiClientError && err.status === 401) {
      await removeUploadedObject(storagePath);
      return {
        verdict: "auth-expired",
        message: "Sign in again to finish sending. Nothing was sent under another account.",
      };
    }
    if (err instanceof ApiClientError && err.status === 403) {
      // Permission/assignment refusal for THIS photo only: park it
      // preserved and let unrelated authorized photos proceed. It is
      // not an expired session.
      await removeUploadedObject(storagePath);
      return {
        verdict: "parked",
        message: "You no longer have access to send this photo. It stays saved on this phone for office review.",
      };
    }
    if (
      err instanceof ApiClientError &&
      err.status === 404 &&
      receiptAttempted &&
      err.message === "Not found"
    ) {
      // Receipt endpoint disabled (gate off): retry later, never park
      // permanently for a flag state.
      await removeUploadedObject(storagePath);
      return {
        verdict: "deferred",
        message: "Field sync is not enabled yet. This photo stays saved on this phone.",
      };
    }
    if (err instanceof ApiClientError && err.status === 404 && receiptAttempted) {
      await removeUploadedObject(storagePath);
      return {
        verdict: "parked",
        message: "The record this photo belongs to is no longer available. The photo stays saved on this phone for office review.",
      };
    }
    // Unknown outcome: if the receipt POST was attempted it may have
    // committed, so preserve the object; the replay dedupes.
    if (!receiptAttempted) await removeUploadedObject(storagePath);
    return {
      verdict: "transport-failed",
      message: "Couldn't confirm this reached the office. It stays saved on this phone and will retry.",
    };
  }
}

export type FieldOfficeReviewDecisionResult = { ok: true } | { ok: false; error: string };

export async function decideFieldOfficeReviewAction(
  recordId: string,
  action: "apply" | "discard",
  reason?: string,
): Promise<FieldOfficeReviewDecisionResult> {
  if (!isFieldTargetEnabled()) return { ok: false, error: "Field office review is not enabled." };
  const token = await getSessionToken();
  if (!token) return { ok: false, error: "Authentication is required." };
  if (action === "discard" && !reason?.trim()) {
    return { ok: false, error: "Discarding a photo requires a reason. Photos are never auto-deleted." };
  }
  try {
    await apiFetch(`/api/v1/field-sync/office-review/${encodeURIComponent(recordId)}/decision`, {
      method: "POST",
      token,
      body: JSON.stringify({ action, ...(reason?.trim() ? { reason: reason.trim() } : {}) }),
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof ApiClientError ? err.message : "That decision could not be recorded.",
    };
  }
  revalidatePath("/dashboard/needs-you");
  revalidatePath("/field");
  return { ok: true };
}
