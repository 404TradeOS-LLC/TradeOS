"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiFetch, ApiClientError } from "@/lib/api";
import { actionErrorMessage } from "@/lib/action-errors";
import { getSessionToken } from "@/lib/session";

import { withJobRevision } from "@/lib/job-revision";

export type FieldActionState = { error?: string; retryable?: boolean } | undefined;

const TRANSITIONS = {
  startTravel: "start-travel",
  arrive: "arrive",
  pause: "pause",
  resume: "resume",
  complete: "complete",
} as const;

type FieldTransition = keyof typeof TRANSITIONS;

export async function transitionFieldJobAction(_previous: FieldActionState, formData: FormData): Promise<FieldActionState> {
  const token = await getSessionToken();
  const jobId = String(formData.get("jobId") ?? "").trim();
  const transition = String(formData.get("transition") ?? "") as FieldTransition;
  const reason = String(formData.get("reason") ?? "").trim();

  if (!token) return { error: "Authentication is required." };
  if (!jobId || !(transition in TRANSITIONS)) return { error: "Choose a valid job action." };
  if (transition === "pause" && !reason) return { error: "Add a reason before pausing the job." };

  let payload: ReturnType<typeof withJobRevision>;
  try {
    payload = withJobRevision(formData.get("expectedUpdatedAt"), reason ? { reason } : {});
    // Validation fallback: withJobRevision throws only for a missing/invalid
    // revision form field (parse fallback, audit logging standard exempt).
    // eslint-disable-next-line tradeos/no-silent-action-error
  } catch {
    return { error: "Job revision is unavailable. Refresh this workspace before saving." };
  }

  try {
    await apiFetch(`/api/v1/jobs/${jobId}/${TRANSITIONS[transition]}`, {
      method: "POST",
      token,
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return { error: actionErrorMessage(error, { action: "transitionFieldJobAction", jobId }, { fallbackMessage: "Unable to update this job." }) };
  }

  revalidatePath("/field");
  redirect(`/field?job=${encodeURIComponent(jobId)}&updated=1`);
}

async function saveFieldJobNote(jobId: string, body: string, clientMutationId?: string): Promise<FieldActionState> {
  const token = await getSessionToken();

  if (!token) return { error: "Authentication is required." };
  if (!jobId || !body) return { error: "Write a note before saving." };
  if (body.length > 5_000) return { error: "Keep notes to 5,000 characters or fewer." };

  try {
    await apiFetch(`/api/v1/jobs/${jobId}/notes`, {
      method: "POST",
      token,
      body: JSON.stringify(clientMutationId ? { body, clientMutationId } : { body }),
    });
  } catch (error) {
    // Audit FLOW-2: a transient backend failure (5xx, 429, or a
    // transport error reaching the API) is not a definitive refusal —
    // mark it retryable so the offline outbox keeps the note queued
    // instead of parking it for review.
    const retryable =
      !(error instanceof ApiClientError) || error.status >= 500 || error.status === 429;
    return {
      error: actionErrorMessage(error, { action: "addFieldJobNoteAction", jobId }, { fallbackMessage: "Unable to save this note." }),
      retryable,
    };
  }

  revalidatePath("/field");
  return undefined;
}

export async function addFieldJobNoteAction(_previous: FieldActionState, formData: FormData): Promise<FieldActionState> {
  const jobId = String(formData.get("jobId") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();

  const result = await saveFieldJobNote(jobId, body);
  if (result?.error) return result;

  redirect(`/field?job=${encodeURIComponent(jobId)}&updated=1`);
}

/**
 * Flush one note from the on-device field outbox (dark slice, gated by
 * FIELD_OFFLINE_QUEUE_ENABLED outside production). Same session, tenant,
 * and validation gates as the note form; the only difference is no
 * redirect, so a background flush never hijacks the page the contractor
 * is looking at. A returned non-retryable error is a definitive
 * refusal the outbox parks for review; a retryable error (transient
 * backend/transport failure, audit FLOW-2) keeps the note queued.
 */
export async function flushFieldJobNoteAction(jobId: string, body: string, clientMutationId?: string): Promise<FieldActionState> {
  return saveFieldJobNote(jobId.trim(), body.trim(), clientMutationId?.trim() || undefined);
}
