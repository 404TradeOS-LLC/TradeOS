"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { apiFetch, ApiClientError, getInvoice, Invoice } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";
import { FormActionState } from "./customers";
import {
  isUnconfirmedPaymentError,
  reconcileRecordedPayment,
} from "./invoice-payment-reconciliation";
import {
  parseManualLineItems,
  scaleManualLinesForProgress,
  type ManualInvoiceLine,
} from "./manual-invoice-lines";
import { parseInvoiceDueDate } from "./invoice-due-date";

export type CreateInvoiceResult =
  | { invoiceId: string }
  | { error: string; unconfirmed?: boolean; billingCapExceeded?: boolean };

export async function createInvoiceAction(formData: FormData): Promise<CreateInvoiceResult> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const key = String(formData.get("createRequestKey") ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
    return { error: "Refresh this form before creating an invoice." };
  }
  const estimateId = String(formData.get("estimateId") ?? "");
  const proposalId = String(formData.get("proposalId") ?? "").trim();
  const type = String(formData.get("type") ?? "full");
  const percentComplete = String(formData.get("percentComplete") ?? "").trim();
  const parsedDueDate = parseInvoiceDueDate(String(formData.get("dueDate") ?? ""));
  if ("error" in parsedDueDate) return { error: parsedDueDate.error };
  const dueDate = parsedDueDate.date ?? "";
  const notes = String(formData.get("notes") ?? "").trim();
  // Cumulative billing-cap override (audit finding 10): present only after
  // the cap refusal revealed the reason field. The backend records who
  // (the session actor), this why, and the server-derived overage.
  const billingCapOverrideReason = String(formData.get("billingCapOverrideReason") ?? "").trim();

  if (type === "progress" && !percentComplete) return { error: "Enter a percent complete for a progress invoice." };

  // With no estimate selected, the invoice is built from manually entered
  // line items. The backend already accepts direct lineItems without an
  // estimateId (it throws only when both are absent), so the estimate path
  // below is unchanged and this branch only adds the manual path. The
  // parsing itself lives in manual-invoice-lines.ts, where it is executed
  // directly by tests instead of only shape-pinned here.
  let lineItems: ManualInvoiceLine[] | undefined;
  if (!estimateId) {
    const parsed = parseManualLineItems(formData);
    if ("error" in parsed) return { error: parsed.error };
    lineItems = scaleManualLinesForProgress(parsed.lines, type, percentComplete);
  }

  let invoice: Invoice;
  try {
    invoice = await apiFetch<Invoice>("/api/v1/invoices/drafts", {
      method: "POST",
      token: token ?? undefined,
      headers: { "Idempotency-Key": key },
      body: JSON.stringify({
        projectId,
        estimateId: estimateId || undefined,
        proposalId: estimateId && proposalId ? proposalId : undefined,
        type,
        percentComplete: type === "progress" ? Number(percentComplete) : undefined,
        dueDate: dueDate || undefined,
        notes: notes || undefined,
        lineItems,
        billingCapOverride: billingCapOverrideReason
          ? { reason: billingCapOverrideReason }
          : undefined,
      }),
    });
  } catch (err) {
    if (err instanceof ApiClientError && [400, 401, 403, 404, 422].includes(err.status)) return { error: err.message };
    // A billing-cap refusal is a definitive no-save (nothing was created),
    // not an unconfirmed save: the form must accept a corrected submission
    // with an override reason instead of retaining the refused attempt.
    if (
      err instanceof ApiClientError &&
      err.status === 409 &&
      (err.details as { code?: string } | undefined)?.code === "billing_cap_exceeded"
    ) {
      return { error: err.message, billingCapExceeded: true };
    }
    if (err instanceof ApiClientError && err.status === 409) return { error: err.message, unconfirmed: true };
    logActionError(err, { action: "createInvoiceAction", projectId });
    return { error: "Could not confirm whether the draft was saved.", unconfirmed: true };
  }

  if (!invoice?.id || invoice.projectId !== projectId) {
    return { error: "Could not confirm whether the draft was saved.", unconfirmed: true };
  }
  revalidatePath(`/projects/${projectId}`);
  return { invoiceId: invoice.id };
}

export async function updateInvoiceAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const invoiceId = String(formData.get("invoiceId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const parsedDueDate = parseInvoiceDueDate(String(formData.get("dueDate") ?? ""));
  if ("error" in parsedDueDate) return { error: parsedDueDate.error };
  const dueDate = parsedDueDate.date ?? "";
  const notes = String(formData.get("notes") ?? "").trim();
  const editMode = String(formData.get("editMode") ?? "");

  // Line editing is offered only for manual full drafts (see the edit
  // form); progress and estimate-linked drafts submit due-date-only edits,
  // and the backend 409s any line replacement on those invoices regardless
  // of what a crafted submission claims. Full invoices need no progress
  // scaling, so the parsed lines post as-is.
  let lineItems: ManualInvoiceLine[] | undefined;
  if (editMode === "lines") {
    const parsed = parseManualLineItems(formData);
    if ("error" in parsed) return { error: parsed.error };
    lineItems = parsed.lines;
  }

  try {
    await apiFetch(`/api/v1/invoices/${invoiceId}`, {
      method: "PATCH",
      token: token ?? undefined,
      body: JSON.stringify({
        lineItems,
        dueDate: dueDate || null,
        notes: notes || null,
      }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "updateInvoiceAction", invoiceId, projectId }) };
  }

  revalidatePath(`/projects/${projectId}/invoices/${invoiceId}`);
  redirect(`/projects/${projectId}/invoices/${invoiceId}`);
}

// Terminal actions return their refusal instead of throwing to an
// error page (audit Dec 27 §5.3): a 403 role, a 409 state conflict,
// or a missing customer email renders inline in the confirm step.
export async function sendInvoiceAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("invoiceId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await apiFetch(`/api/v1/invoices/${id}/send`, { method: "POST", token: token ?? undefined });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "sendInvoiceAction", invoiceId: id, projectId }) };
  }
  revalidatePath(`/projects/${projectId}/invoices/${id}`);
  redirect(`/projects/${projectId}/invoices/${id}`);
}

export async function markInvoicePaidAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("invoiceId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await apiFetch(`/api/v1/invoices/${id}/mark-paid`, { method: "POST", token: token ?? undefined });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "markInvoicePaidAction", invoiceId: id, projectId }) };
  }
  revalidatePath(`/projects/${projectId}/invoices/${id}`);
  redirect(`/projects/${projectId}/invoices/${id}`);
}

export async function recordInvoicePaymentAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("invoiceId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const amountRaw = String(formData.get("amount") ?? "").trim();
  const paymentDate = String(formData.get("paymentDate") ?? "").trim();
  const method = String(formData.get("method") ?? "").trim();
  const reference = String(formData.get("reference") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const amount = Number(amountRaw);

  // DES-7 (d): Payment Failure is a failed manual record-payment attempt.
  // A failed attempt — validation or server error — records the reason on
  // the invoice (`invoice.payment_failed`) so the detail page shows the
  // Payment Failure state instead of silently staying in its prior state.
  // Recording is best-effort: if it fails, the original failure is still
  // what the form reports.
  const recordFailure = async (message: string): Promise<FormActionState> => {
    if (id) {
      try {
        await apiFetch(`/api/v1/invoices/${id}/payment-failures`, {
          method: "POST",
          token: token ?? undefined,
          body: JSON.stringify({ reason: message }),
        });
      } catch (recordErr) {
        // Best-effort: the original failure is what the form reports, but
        // the failed recording itself must leave a server record.
        logActionError(
          recordErr,
          { action: "recordInvoicePaymentAction.recordFailure", invoiceId: id, projectId },
          { level: "warn", logDomainErrors: true },
        );
      }
    }
    revalidatePath(`/projects/${projectId}/invoices/${id}`);
    return { error: message };
  };

  const createRequestKey = String(formData.get("createRequestKey") ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(createRequestKey)) {
    return { error: "Refresh this form before recording a payment." };
  }

  if (!Number.isFinite(amount) || amount <= 0) return recordFailure("Enter a payment amount greater than zero.");
  if (!paymentDate) return recordFailure("Choose the payment date.");
  if (!method) return recordFailure("Choose a payment method.");

  // DES-7 (d) round-3: the attempt start binds reconciliation to THIS
  // attempt. The form's idempotency key makes a resubmit replay instead
  // of duplicating, but this reconciliation read still needs the bound:
  // without it an earlier identical payment inside the window would
  // falsely confirm a new attempt that failed before committing.
  const attemptStartedAt = new Date();
  try {
    await apiFetch(`/api/v1/invoices/${id}/payments`, {
      method: "POST",
      headers: { "Idempotency-Key": createRequestKey },
      token: token ?? undefined,
      body: JSON.stringify({
        amount,
        paymentDate: `${paymentDate}T00:00:00.000Z`,
        method,
        reference: reference || undefined,
        notes: notes || undefined,
      }),
    });
  } catch (err) {
    // DES-7 (d) round-2: a transport failure, or a 2xx whose body cannot be
    // parsed, does not mean the payment failed — the payments POST commits
    // before the backend writes its 201, so the payment may already be
    // recorded. Reconcile the invoice's recorded payments first: a match
    // means the payment landed and the action succeeds; no match (or a
    // failed reconciliation read) is UNCONFIRMED — return it without
    // persisting a `payment_failed` event, so the detail page never claims
    // a recorded payment failed and never tells the contractor to record
    // it again. Only a confirmed HTTP rejection records a failure.
    if (isUnconfirmedPaymentError(err)) {
      logActionError(err, { action: "recordInvoicePaymentAction", invoiceId: id, projectId, unconfirmed: true });
      const recorded = await reconcileRecordedPayment(() => getInvoice(token ?? "", id), { amount, paymentDate, method, }, new Date(), attemptStartedAt);
      if (recorded) {
        revalidatePath(`/projects/${projectId}/invoices/${id}`);
        // Tier-1 item 4: the confirmed landing carries the attempt key
        // so the form retires exactly that key (rotates to a fresh one
        // for the next payment) instead of resubmitting it.
        redirect(`/projects/${projectId}/invoices/${id}?paymentRecorded=1&key=${encodeURIComponent(createRequestKey)}`);
      }
      revalidatePath(`/projects/${projectId}/invoices/${id}`);
      return {
        error: "Could not confirm whether the payment was recorded. Check the payment list on this invoice before recording it again.",
        unconfirmed: true,
      };
    }
    return recordFailure(actionErrorMessage(err, { action: "recordInvoicePaymentAction", invoiceId: id, projectId }));
  }

  revalidatePath(`/projects/${projectId}/invoices/${id}`);
  // Tier-1 item 4: confirmed landing carries the attempt key for
  // retirement/rotation (see the reconciled path above). Failure and
  // unconfirmed returns deliberately carry no marker, so the attempt
  // key stays stable for the retry.
  redirect(`/projects/${projectId}/invoices/${id}?paymentRecorded=1&key=${encodeURIComponent(createRequestKey)}`);
}

export async function voidInvoiceAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("invoiceId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await apiFetch(`/api/v1/invoices/${id}/void`, { method: "POST", token: token ?? undefined });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "voidInvoiceAction", invoiceId: id, projectId }) };
  }
  revalidatePath(`/projects/${projectId}/invoices/${id}`);
  redirect(`/projects/${projectId}/invoices/${id}`);
}
