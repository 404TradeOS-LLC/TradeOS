"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/**
 * S103 dispute actions (design 2026-12-26, sandbox-only/dark).
 * Owner/admin is enforced by the API; both actions fail closed while
 * the livemode fence is off. The re-request action NEVER sends
 * anything to the customer — it only records the explicit gate.
 */

function disputeIdFrom(formData: FormData): string {
  const disputeId = String(formData.get("disputeId") ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(disputeId)) {
    throw new Error("Invalid dispute reference");
  }
  return disputeId;
}

/** Stripe link-out for evidence: mint a single-use dashboard link. */
export async function openDisputeProviderAction(formData: FormData): Promise<never> {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  const disputeId = disputeIdFrom(formData);
  const result = await apiFetch<{ url?: string }>(
    `/api/v1/portal-payments/disputes/${disputeId}/stripe-link`,
    { token, method: "POST" },
  );
  if (!result.url) throw new Error("Stripe did not return a dashboard link");
  redirect(result.url);
}

/** Gated re-request: explicit confirmation, records only, sends nothing. */
export async function confirmDisputeReRequestAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  if (formData.get("confirm") !== "true") {
    throw new Error("Explicit confirmation is required to re-request payment");
  }
  const disputeId = disputeIdFrom(formData);
  const projectId = String(formData.get("projectId") ?? "");
  const invoiceId = String(formData.get("invoiceId") ?? "");
  await apiFetch(`/api/v1/portal-payments/disputes/${disputeId}/re-request`, {
    token,
    method: "POST",
    body: JSON.stringify({ confirm: true }),
  });
  if (projectId && invoiceId) {
    revalidatePath(`/projects/${projectId}/invoices/${invoiceId}`);
  }
}
