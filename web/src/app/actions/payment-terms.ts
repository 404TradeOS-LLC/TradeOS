"use server";

import { revalidatePath } from "next/cache";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";
import { FormActionState } from "./customers";

/**
 * S102 milestone actions. Billing creates the linked draft invoice at the
 * exact milestone amount (server-derived); due state is visibility only —
 * nothing auto-sends. Waive requires a reason and is audited server-side.
 */
async function milestoneAction(
  formData: FormData,
  action: "bill" | "mark-due" | "waive",
): Promise<FormActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const milestoneId = String(formData.get("milestoneId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!projectId || !milestoneId) return { error: "Milestone is missing." };
  if (action === "waive" && reason.length < 3) {
    return { error: "Waiving a milestone requires a reason." };
  }
  try {
    await apiFetch(`/api/v1/billing-milestones/${milestoneId}/${action}`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify(action === "waive" ? { reason } : {}),
    });
  } catch (err) {
    logActionError(err, { action: `milestone-${action}`, projectId, milestoneId });
    return { error: actionErrorMessage(err, { action: `milestone-${action}`, projectId, milestoneId }) };
  }
  revalidatePath(`/projects/${projectId}`);
  return undefined;
}

export async function billMilestoneAction(
  _prev: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  return milestoneAction(formData, "bill");
}

export async function markMilestoneDueAction(
  _prev: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  return milestoneAction(formData, "mark-due");
}

export async function splitMilestoneAction(
  _prev: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const token = await getSessionToken();
  const projectId = String(formData.get("projectId") ?? "");
  const milestoneId = String(formData.get("milestoneId") ?? "");
  const firstAmount = Number(String(formData.get("firstAmount") ?? "").trim());
  if (!projectId || !milestoneId) return { error: "Milestone is missing." };
  if (!Number.isFinite(firstAmount) || firstAmount <= 0) {
    return { error: "Enter the first part amount to split off." };
  }
  try {
    await apiFetch(`/api/v1/billing-milestones/${milestoneId}/split`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ firstAmountCents: Math.round(firstAmount * 100) }),
    });
  } catch (err) {
    logActionError(err, { action: "milestone-split", projectId, milestoneId });
    return { error: actionErrorMessage(err, { action: "milestone-split", projectId, milestoneId }) };
  }
  revalidatePath(`/projects/${projectId}`);
  return undefined;
}

export async function waiveMilestoneAction(
  _prev: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  return milestoneAction(formData, "waive");
}

/**
 * S102 D5: save org payment-terms defaults. They prefill new proposals for
 * the contractor to review — never auto-applied unseen.
 */
export type PaymentTermsDefaultsActionState = { error?: string; success?: string } | undefined;

export async function savePaymentTermsDefaultsAction(
  _prev: PaymentTermsDefaultsActionState,
  formData: FormData,
): Promise<PaymentTermsDefaultsActionState> {
  const { readPaymentTerms } = await import("@/lib/payment-terms-form");
  const parsed = readPaymentTerms(formData);
  if ("error" in parsed) return { error: parsed.error };
  if (!parsed.value) return { error: "Add at least one payment row, or leave the current defaults unchanged." };
  const token = await getSessionToken();
  try {
    await apiFetch("/api/v1/settings/payment-terms-defaults", {
      method: "PUT",
      token: token ?? undefined,
      body: JSON.stringify(parsed.value),
    });
  } catch (err) {
    logActionError(err, { action: "savePaymentTermsDefaultsAction" });
    return { error: actionErrorMessage(err, { action: "savePaymentTermsDefaultsAction" }) };
  }
  revalidatePath("/settings");
  return { success: "Payment schedule defaults saved. They will prefill new proposals for your review." };
}

/**
 * S102 D5: clear org payment-terms defaults. Future proposals stop
 * pre-filling; existing proposals keep their authored terms.
 */
export async function clearPaymentTermsDefaultsAction(
  _prev: PaymentTermsDefaultsActionState,
  _formData: FormData,
): Promise<PaymentTermsDefaultsActionState> {
  const token = await getSessionToken();
  try {
    await apiFetch("/api/v1/settings/payment-terms-defaults", {
      method: "DELETE",
      token: token ?? undefined,
    });
  } catch (err) {
    logActionError(err, { action: "clearPaymentTermsDefaultsAction" });
    return { error: actionErrorMessage(err, { action: "clearPaymentTermsDefaultsAction" }) };
  }
  revalidatePath("/settings");
  return { success: "Payment schedule defaults cleared. New proposals will start without a prefilled schedule." };
}
