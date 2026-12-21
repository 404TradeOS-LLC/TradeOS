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

export async function waiveMilestoneAction(
  _prev: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  return milestoneAction(formData, "waive");
}
