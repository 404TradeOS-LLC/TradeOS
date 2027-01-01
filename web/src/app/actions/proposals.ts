"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { apiFetch, apiFetchWithResponse, Proposal } from "@/lib/api";
import { customerPortalApiFetch } from "@/lib/customer-portal-session";
import { getSessionToken } from "@/lib/session";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";
import {
  buildEstimateReviewUrl,
  buildNoMatchConfirmationDescription,
  classifyProposalCreateError,
  isValidIdempotencyKey,
  PROPOSAL_STATUS_CHECK_NO_MATCH_EVENT_TYPE,
  PROPOSAL_STATUS_CHECK_NO_MATCH_TITLE,
} from "@/lib/proposal-status-check";
import { FormActionState } from "./customers";
import { readPaymentTerms } from "@/lib/payment-terms-form";

type CreateProposalActionState =
  | FormActionState
  | { error: string; statusCheck: true; outcome: "unknown" | "key-reuse" };

/**
 * State for proposal mutations that advance the proposal revision (the
 * editor save and selection/allowance writes). On success the action
 * returns `proposalUpdatedAt` — the exact revision its own guarded write
 * produced — so the mounted editor can adopt that token without a
 * remount (which would discard unsaved fields) and without adopting a
 * refreshed prop revision (which could contain another writer's edit).
 */
export type ProposalActionState = { error?: string; proposalUpdatedAt?: string } | undefined;

export async function createProposalAction(_prev: CreateProposalActionState, formData: FormData): Promise<CreateProposalActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  const estimateId = String(formData.get("estimateId") ?? "");
  const companyName = String(formData.get("companyName") ?? "").trim();
  const showLineItemDetail = formData.get("showLineItemDetail") === "on";
  const scopeOfWork = String(formData.get("scopeOfWork") ?? "").trim();
  const assumptions = String(formData.get("assumptions") ?? "").trim();
  const exclusions = String(formData.get("exclusions") ?? "").trim();
  const timeline = String(formData.get("timeline") ?? "").trim();
  const termsAndConditions = String(formData.get("termsAndConditions") ?? "").trim();
  const paymentSchedule = readPaymentTerms(formData);
  // DES-10 Status Check: set only when the contractor explicitly confirmed
  // on the Status Check screen that no proposal for this project and
  // estimate was present in the loaded list, then created again. The
  // service records the confirmation as an activity event on a fresh
  // create; the flag never enters the idempotency hash.
  const confirmedNoMatch = formData.get("confirmedNoMatch") === "1";

  if ("error" in paymentSchedule) {
    return { error: paymentSchedule.error };
  }
  if (!isValidIdempotencyKey(idempotencyKey)) {
    return { error: "Refresh this form before creating the proposal." };
  }

  // DES-10 status check: the create ends in exactly one of five outcomes
  // and the web must tell them apart. The server returns 201 on a create,
  // 200 + `Idempotency-Replayed: true` on a replay, 409 when the key was
  // already used with different details, and a 4xx when it definitively
  // said no. Anything else (5xx, network drop, timeout, abort) leaves the
  // outcome unknown — the draft may or may not exist — so the contractor
  // checks the loaded proposals list instead of guessing.
  let proposal: Proposal;
  let replayed: boolean;
  try {
    const result = await apiFetchWithResponse<Proposal>("/api/v1/proposals", {
      method: "POST",
      token: token ?? undefined,
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        estimateId: estimateId || undefined,
        projectId: projectId || undefined,
        companyName: companyName || undefined,
        showLineItemDetail,
        scopeOfWork: scopeOfWork || undefined,
        assumptions: assumptions || undefined,
        exclusions: exclusions || undefined,
        timeline: timeline || undefined,
        paymentTerms: paymentSchedule.value,
        termsAndConditions: termsAndConditions || undefined,
        ...(confirmedNoMatch ? { confirmedNoMatch: true } : {}),
      }),
    });
    proposal = result.data;
    replayed = result.headers.get("Idempotency-Replayed") === "true";
  } catch (err) {
    logActionError(err, { action: "createProposalAction", projectId, estimateId });
    const { outcome, message } = classifyProposalCreateError(err);
    // A known rejection is an inline error only: the server definitively
    // said no, so there is nothing to check and no retry to offer.
    if (outcome === "known-rejection") {
      return { error: message };
    }
    return { error: message, statusCheck: true, outcome };
  }

  revalidatePath(`/projects/${projectId}`);
  // A replay must never look identical to a fresh create: the detail page
  // shows the one-time "already created by your earlier attempt" notice.
  // Both markers also let the detail page clear the resolved attempt key,
  // so a later new attempt mints fresh instead of replaying this one.
  // The landing carries the resolved key so the clearer removes storage
  // only when its current value still matches — revisiting an older
  // landing URL after a newer attempt started must not delete the newer
  // attempt's key.
  redirect(
    replayed
      ? `/projects/${projectId}/proposals/${proposal.id}?replayed=1&key=${encodeURIComponent(idempotencyKey)}`
      : `/projects/${projectId}/proposals/${proposal.id}?created=1&key=${encodeURIComponent(idempotencyKey)}`,
  );
}

/**
 * DES-10 status check: the explicit, persisted no-match confirmation.
 * After the loaded proposals list shows no draft for this Project and
 * Estimate, returning to Estimate Review records that decision as an
 * activity entry (never a silent default), then redirects to the estimate
 * the draft was created from — or the proposal form for intake-only
 * attempts, which have no estimate to return to. Creating again from
 * there is permitted only after this confirmation.
 */
export async function confirmProposalStatusCheckAction(
  _prev: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const estimateId = String(formData.get("estimateId") ?? "");
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  if (!projectId) return { error: "Project is missing." };

  const at = new Date();
  try {
    await apiFetch("/api/v1/intelligence/activity", {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({
        entityType: estimateId ? "estimate" : "project",
        entityId: estimateId || projectId,
        eventType: PROPOSAL_STATUS_CHECK_NO_MATCH_EVENT_TYPE,
        title: PROPOSAL_STATUS_CHECK_NO_MATCH_TITLE,
        description: buildNoMatchConfirmationDescription(at),
        metadata: {
          projectId,
          ...(estimateId ? { estimateId } : {}),
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
        occurredAt: at.toISOString(),
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "confirmProposalStatusCheckAction", projectId, estimateId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  // DES-10 Status Check: the return carries ?confirmedNoMatch=1 so the
  // estimate builder's create-proposal links (and the intake-only
  // proposal form) thread the flag into the next create, where the
  // server records it. The activity entry posted above stays: it
  // records "saw no match and returned", a different fact from the
  // server-side "created again after a confirmed no-match" — one
  // record per fact, no double-recording of the same fact.
  redirect(`${buildEstimateReviewUrl(projectId, estimateId || null)}?confirmedNoMatch=1`);
}

export async function updateProposalAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const proposalId = String(formData.get("proposalId") ?? "");
  const companyName = String(formData.get("companyName") ?? "").trim();
  const scopeOfWork = String(formData.get("scopeOfWork") ?? "").trim();
  const assumptions = String(formData.get("assumptions") ?? "").trim();
  const exclusions = String(formData.get("exclusions") ?? "").trim();
  const timeline = String(formData.get("timeline") ?? "").trim();
  const termsAndConditions = String(formData.get("termsAndConditions") ?? "").trim();
  const priceLowRaw = String(formData.get("priceLow") ?? "").trim();
  const priceHighRaw = String(formData.get("priceHigh") ?? "").trim();
  const finalPriceRaw = String(formData.get("finalPrice") ?? "").trim();
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
  const showLineItemDetail = formData.get("showLineItemDetail") === "on";
  const estimatorMode = String(formData.get("estimatorOverrideMode") ?? "inherit");
  const estimatorName = String(formData.get("estimatorOverrideName") ?? "").trim();
  if (estimatorMode === "custom" && !estimatorName) {
    return { error: "Enter the estimator name, or choose the Settings default." };
  }
  const estimatorOverride =
    estimatorMode === "suppress"
      ? { suppressed: true as const }
      : estimatorMode === "custom"
        ? {
            name: estimatorName,
            mobile: String(formData.get("estimatorOverrideMobile") ?? "").trim() || null,
            email: String(formData.get("estimatorOverrideEmail") ?? "").trim() || null,
          }
        : null;
  const paymentSchedule = readPaymentTerms(formData);

  if ("error" in paymentSchedule) {
    return { error: paymentSchedule.error };
  }

  let updated: Proposal;
  try {
    updated = await apiFetch<Proposal>(`/api/v1/proposals/${proposalId}`, {
      method: "PATCH",
      token: token ?? undefined,
      body: JSON.stringify({
        companyName: companyName || undefined,
        scopeOfWork: scopeOfWork || undefined,
        assumptions: assumptions || undefined,
        exclusions: exclusions || undefined,
        timeline: timeline || undefined,
        termsAndConditions: termsAndConditions || undefined,
        priceLow: priceLowRaw ? Number(priceLowRaw) : null,
        priceHigh: priceHighRaw ? Number(priceHighRaw) : null,
        finalPrice: finalPriceRaw ? Number(finalPriceRaw) : null,
        showLineItemDetail,
        estimatorOverride,
        expectedUpdatedAt,
        paymentTerms: paymentSchedule.value,
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "updateProposalAction", proposalId, projectId }) };
  }

  revalidatePath(`/projects/${projectId}/proposals/${proposalId}`);
  // No same-URL redirect: it preserves the mounted editor (and its pinned
  // pre-save revision), so a second save would be refused as stale.
  // Returning the saved revision lets the editor adopt exactly the token
  // its own guarded write produced. An older API that omits updatedAt
  // keeps the previous redirect-and-remount behavior.
  if (!updated.updatedAt) {
    redirect(`/projects/${projectId}/proposals/${proposalId}`);
  }
  return { proposalUpdatedAt: updated.updatedAt };
}

// DES-10-F8: Copperline proposal sections 03 (selections) and 04
// (allowances). These actions stay on the proposal detail page (revalidate,
// no redirect) so staff can add several rows in a row. The backend enforces
// the same draft rules as the proposal itself: accepted proposals and
// proposals with a contract reject every write with 409.
function toIsoDueDate(raw: string): string | null | Error {
  if (!raw) return null;
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return new Error("Decision due date must be a valid date.");
  return parsed.toISOString();
}

function readSelectionForm(formData: FormData): { label: string; detail: string | null; status: string; dueDate: string | null } | { error: string } {
  const label = String(formData.get("label") ?? "").trim();
  const detail = String(formData.get("detail") ?? "").trim();
  const status = String(formData.get("status") ?? "action_required");
  const dueDateRaw = String(formData.get("dueDate") ?? "").trim();
  if (!label) return { error: "Selection label is required." };
  if (label.length > 120) return { error: "Selection label must be at most 120 characters." };
  if (detail.length > 500) return { error: "Selection detail must be at most 500 characters." };
  if (status !== "action_required" && status !== "confirmed") {
    return { error: "Selection status must be Action Required or Confirmed." };
  }
  const dueDate = toIsoDueDate(dueDateRaw);
  if (dueDate instanceof Error) return { error: dueDate.message };
  // Creates omit empty fields so the backend defaults apply; updates send
  // null so clearing a field actually clears it.
  return { label, detail: detail || null, status, dueDate };
}

async function mutateProposalSelection(
  method: "POST" | "PATCH" | "DELETE",
  formData: FormData,
  body?: Record<string, unknown>
): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const proposalId = String(formData.get("proposalId") ?? "");
  const selectionId = String(formData.get("selectionId") ?? "");
  // The editor's pinned revision: the API refuses the child write if
  // another writer advanced the proposal first, which is what makes the
  // returned proposalUpdatedAt safe for the editor to adopt.
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
  if (!proposalId) return { error: "Proposal is missing." };
  if (method !== "POST" && !selectionId) return { error: "Selection is missing." };

  let result: { proposalUpdatedAt?: string } | undefined;
  try {
    result = await apiFetch<{ proposalUpdatedAt?: string }>(
      method === "POST"
        ? `/api/v1/proposals/${proposalId}/selections`
        : `/api/v1/proposals/${proposalId}/selections/${selectionId}`,
      {
        method,
        token: token ?? undefined,
        body: JSON.stringify({ ...body, expectedUpdatedAt }),
      }
    );
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "mutateProposalSelection", proposalId, projectId, selectionId, method }) };
  }

  revalidatePath(`/projects/${projectId}/proposals/${proposalId}`);
  return { proposalUpdatedAt: result?.proposalUpdatedAt };
}

export async function createProposalSelectionAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const parsed = readSelectionForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  return mutateProposalSelection("POST", formData, {
    label: parsed.label,
    detail: parsed.detail ?? undefined,
    status: parsed.status,
    dueDate: parsed.dueDate ?? undefined,
  });
}

export async function updateProposalSelectionAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const parsed = readSelectionForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  return mutateProposalSelection("PATCH", formData, {
    label: parsed.label,
    detail: parsed.detail,
    status: parsed.status,
    dueDate: parsed.dueDate,
  });
}

export async function deleteProposalSelectionAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  return mutateProposalSelection("DELETE", formData);
}

function readAllowanceForm(formData: FormData): { description: string; amount: number } | { error: string } {
  const description = String(formData.get("description") ?? "").trim();
  const amountRaw = String(formData.get("amount") ?? "").trim();
  const amount = amountRaw ? Number(amountRaw) : NaN;
  if (!description) return { error: "Allowance description is required." };
  if (description.length > 200) return { error: "Allowance description must be at most 200 characters." };
  if (!amountRaw || Number.isNaN(amount) || amount < 0) {
    return { error: "Allowance amount must be 0 or more." };
  }
  return { description, amount };
}

async function mutateProposalAllowance(
  method: "POST" | "PATCH" | "DELETE",
  formData: FormData,
  body?: Record<string, unknown>
): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const proposalId = String(formData.get("proposalId") ?? "");
  const allowanceId = String(formData.get("allowanceId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
  if (!proposalId) return { error: "Proposal is missing." };
  if (method !== "POST" && !allowanceId) return { error: "Allowance is missing." };

  let result: { proposalUpdatedAt?: string } | undefined;
  try {
    result = await apiFetch<{ proposalUpdatedAt?: string }>(
      method === "POST"
        ? `/api/v1/proposals/${proposalId}/allowances`
        : `/api/v1/proposals/${proposalId}/allowances/${allowanceId}`,
      {
        method,
        token: token ?? undefined,
        body: JSON.stringify({ ...body, expectedUpdatedAt }),
      }
    );
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "mutateProposalAllowance", proposalId, projectId, allowanceId, method }) };
  }

  revalidatePath(`/projects/${projectId}/proposals/${proposalId}`);
  return { proposalUpdatedAt: result?.proposalUpdatedAt };
}

export async function createProposalAllowanceAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const parsed = readAllowanceForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  return mutateProposalAllowance("POST", formData, { description: parsed.description, amount: parsed.amount });
}

export async function updateProposalAllowanceAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const parsed = readAllowanceForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  return mutateProposalAllowance("PATCH", formData, { description: parsed.description, amount: parsed.amount });
}

export async function deleteProposalAllowanceAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  return mutateProposalAllowance("DELETE", formData);
}

/**
 * Lifecycle transitions from the proposal detail page (#1728): the form
 * presents the editor's pinned revision, the backend refuses with 409
 * proposal_revision_conflict if another writer advanced the proposal
 * first, and the returned post-transition revision is safe for the
 * mounted editor to adopt. No same-URL redirect — it preserved the
 * provider's stale pinned revision, so the next editor/selection save
 * was refused as stale. An older API that omits updatedAt keeps the
 * previous redirect behavior.
 */
function lifecycleRevision(formData: FormData): string | undefined {
  return String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
}

function reconcileLifecycle(
  updated: Proposal,
  projectId: string,
  proposalId: string,
): ProposalActionState {
  revalidatePath(`/projects/${projectId}/proposals/${proposalId}`);
  if (!updated.updatedAt) {
    redirect(`/projects/${projectId}/proposals/${proposalId}`);
  }
  return { proposalUpdatedAt: updated.updatedAt };
}

export async function sendProposalAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const expectedUpdatedAt = lifecycleRevision(formData);

  let updated: Proposal;
  try {
    updated = await apiFetch<Proposal>(`/api/v1/proposals/${id}/send`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ expectedUpdatedAt }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "sendProposalAction", proposalId: id, projectId }) };
  }

  return reconcileLifecycle(updated, projectId, id);
}

export async function resendProposalAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const expectedUpdatedAt = lifecycleRevision(formData);

  let updated: Proposal;
  try {
    updated = await apiFetch<Proposal>(`/api/v1/proposals/${id}/resend`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ expectedUpdatedAt }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "resendProposalAction", proposalId: id, projectId }) };
  }

  return reconcileLifecycle(updated, projectId, id);
}

export async function markProposalViewedAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");

  try {
    await apiFetch(`/api/v1/proposals/${id}/mark-viewed`, { method: "POST", token: token ?? undefined });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "markProposalViewedAction", proposalId: id, projectId }) };
  }

  revalidatePath(`/projects/${projectId}/proposals/${id}`);
  redirect(`/projects/${projectId}/proposals/${id}`);
}

export async function markProposalViewedSubmit(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");

  await apiFetch(`/api/v1/proposals/${id}/mark-viewed`, { method: "POST", token: token ?? undefined });

  revalidatePath(`/projects/${projectId}/proposals/${id}`);
  redirect(`/projects/${projectId}/proposals/${id}`);
}

export async function acceptProposalAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  // Beta fix-list item #7 (first slice): the staff "Mark accepted" was a
  // one-click submit with no signer captured, so the acceptance carried
  // no proof of who accepted. Staff acceptance now requires the same
  // record the governed portal path writes (DES-10-F7): the customer's
  // printed name plus a drawn signature, and staff confirmation that the
  // customer provided them. The server re-checks every requirement; the
  // signer email is resolved server-side from the linked customer
  // record, never a form value.
  const signerName = String(formData.get("signerName") ?? "").trim();
  const signatureDataUrl = String(formData.get("signatureDataUrl") ?? "").trim();
  const confirmed = formData.get("confirmed") === "true";
  if (!confirmed || !signerName || !signatureDataUrl.startsWith("data:image/") || !isValidSignatureDataUrl(signatureDataUrl)) {
    return { error: "Enter the customer's full name, capture their drawn signature, and confirm the customer provided it." };
  }

  let updated: Proposal;
  try {
    updated = await apiFetch<Proposal>(`/api/v1/proposals/${id}/accept`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ signerName, signatureDataUrl, expectedUpdatedAt: lifecycleRevision(formData) }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "acceptProposalAction", proposalId: id, projectId }) };
  }

  return reconcileLifecycle(updated, projectId, id);
}

export async function acceptProposalSubmit(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  // Same staff-acceptance proof as acceptProposalAction: a signer name
  // plus a drawn signature, confirmed as customer-provided.
  const signerName = String(formData.get("signerName") ?? "").trim();
  const signatureDataUrl = String(formData.get("signatureDataUrl") ?? "").trim();
  const confirmed = formData.get("confirmed") === "true";
  if (!confirmed || !signerName || !signatureDataUrl.startsWith("data:image/") || !isValidSignatureDataUrl(signatureDataUrl)) {
    throw new Error("Enter the customer's full name, capture their drawn signature, and confirm the customer provided it.");
  }

  await apiFetch(`/api/v1/proposals/${id}/accept`, {
    method: "POST",
    token: token ?? undefined,
    body: JSON.stringify({ signerName, signatureDataUrl }),
  });

  revalidatePath(`/projects/${projectId}/proposals/${id}`);
  redirect(`/projects/${projectId}/proposals/${id}`);
}

/**
 * Record a customer's in-person/phone/signed-copy approval without sending
 * email or pretending that the proposal was delivered through TradeOS.
 */
export async function acceptOfflineProposalAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const proposalId = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const channel = String(formData.get("channel") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const confirmed = formData.get("confirmed") === "true";
  if (!confirmed || !["in_person", "phone", "signed_document"].includes(channel) || note.length < 10 || note.length > 500) {
    return { error: "Confirm the customer's approval, select a method, and provide a 10-500 character note." };
  }

  let updated: Proposal;
  try {
    updated = await apiFetch<Proposal>(`/api/v1/proposals/${proposalId}/accept-offline`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ channel, note, confirmed, expectedUpdatedAt: lifecycleRevision(formData) }),
    });
  } catch (error) {
    return { error: actionErrorMessage(error, { action: "acceptOfflineProposalAction", proposalId, projectId }, { fallbackMessage: "Unable to record offline acceptance." }) };
  }

  return reconcileLifecycle(updated, projectId, proposalId);
}

/**
 * DES-10-F7: governed public-portal acceptance. The customer answers from
 * a redeemed magic-link session — no staff JWT. The drawn signature is
 * required: a typed name alone is not attributable. The signer email is
 * the customer record's email on file (resolved server-side), never a
 * caller-supplied value. On success the page re-renders with the recorded
 * approval instead of the form, so a refresh cannot re-submit it.
 */

// DES-10-F7 (review repair): the API is authoritative, but the action
// pre-checks the same rule so an empty payload never leaves the server:
// the data URL must be a base64 raster image that decodes to bytes, not a
// bare `data:image/` prefix. Mirrors
// app/modules/proposals/signatureValidation.ts.
const SIGNATURE_DATA_URL_PATTERN = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function isValidSignatureDataUrl(value: string): boolean {
  const match = SIGNATURE_DATA_URL_PATTERN.exec(value);
  if (!match) return false;
  try {
    return atob(match[2]).length > 0;
    // Parse fallback on customer-supplied input: exempt from action-error
    // logging per the audit standard (domain/parse fallbacks).
    // eslint-disable-next-line tradeos/no-silent-action-error
  } catch {
    return false;
  }
}

export async function acceptPortalProposalAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const signerName = String(formData.get("signerName") ?? "").trim();
  const signatureDataUrl = String(formData.get("signatureDataUrl") ?? "").trim();
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
  const reviewed = formData.get("reviewed") === "true";
  if (!reviewed || !signerName || !signatureDataUrl.startsWith("data:image/") || !isValidSignatureDataUrl(signatureDataUrl)) {
    return { error: "Review the scope, allowances, and terms, enter your full name, and draw your signature." };
  }

  const requestHeaders = await headers();
  const forwardedFor = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
  try {
    await customerPortalApiFetch(`/api/v1/customer-portal/proposals/${id}/accept`, {
      method: "POST",
      body: JSON.stringify({
        signerName,
        signatureDataUrl,
        signatureIpReported: forwardedFor || requestHeaders.get("x-real-ip") || undefined,
        signatureUserAgentReported: requestHeaders.get("user-agent") || undefined,
        expectedUpdatedAt,
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "acceptPortalProposalAction", proposalId: id, projectId }, { passthroughErrorMessage: true }) };
  }

  revalidatePath(`/customer-portal/proposals/${id}`);
  revalidatePath(`/customer-portal/projects/${projectId}`);
  redirect(`/customer-portal/proposals/${id}`);
}

/**
 * DES-10-F7: governed public-portal decline. Same token scoping and audit
 * trail as the portal accept, minus the signature; the optional reason is
 * recorded with the decline. The project is deliberately left untouched.
 */
export async function declinePortalProposalAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
  if (reason.length > 500) {
    return { error: "Decline reason must be 500 characters or fewer." };
  }

  try {
    await customerPortalApiFetch(`/api/v1/customer-portal/proposals/${id}/decline`, {
      method: "POST",
      body: JSON.stringify({ reason: reason || undefined, expectedUpdatedAt }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "declinePortalProposalAction", proposalId: id, projectId }, { passthroughErrorMessage: true }) };
  }

  revalidatePath(`/customer-portal/proposals/${id}`);
  revalidatePath(`/customer-portal/projects/${projectId}`);
  redirect(`/customer-portal/proposals/${id}`);
}

/**
 * Portal Request changes (dark prep 2026-12-26). Token-scoped portal
 * endpoint only; a note is required. The API 503s while
 * PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED is off, and the form section
 * is hidden unless the web env sets the same flag — so this records
 * nothing, sends nothing, and touches no money until enabled.
 */
export async function requestChangesPortalProposalAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "").trim() || undefined;
  if (note.length < 1 || note.length > 1000) {
    return { error: "Tell your contractor what to change (1-1000 characters)." };
  }

  try {
    await customerPortalApiFetch(`/api/v1/customer-portal/proposals/${id}/request-changes`, {
      method: "POST",
      body: JSON.stringify({ note, expectedUpdatedAt }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "requestChangesPortalProposalAction", proposalId: id, projectId }, { passthroughErrorMessage: true }) };
  }

  revalidatePath(`/customer-portal/proposals/${id}`);
  revalidatePath(`/customer-portal/projects/${projectId}`);
  redirect(`/customer-portal/proposals/${id}`);
}

export async function rejectProposalAction(_prev: ProposalActionState, formData: FormData): Promise<ProposalActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const expectedUpdatedAt = lifecycleRevision(formData);

  let updated: Proposal;
  try {
    updated = await apiFetch<Proposal>(`/api/v1/proposals/${id}/reject`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ expectedUpdatedAt }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "rejectProposalAction", proposalId: id, projectId }) };
  }

  return reconcileLifecycle(updated, projectId, id);
}

export async function duplicateProposalAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");

  let proposal: Proposal;
  try {
    proposal = await apiFetch<Proposal>(`/api/v1/proposals/${id}/duplicate`, {
      method: "POST",
      token: token ?? undefined,
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "duplicateProposalAction", proposalId: id, projectId }) };
  }

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}/proposals/${proposal.id}`);
}
