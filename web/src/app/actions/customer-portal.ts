"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { issueCustomerPortalAccessToken } from "@/lib/api";
import { customerPortalApiFetch } from "@/lib/customer-portal-session";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";
import { getSessionToken } from "@/lib/session";

export type CustomerPortalLinkActionState = {
  error?: string;
  link?: string;
  expiresAt?: string;
};

export async function issueCustomerPortalLinkAction(customerId: string): Promise<CustomerPortalLinkActionState> {
  const token = await getSessionToken();
  if (!token) return { error: "Your contractor session has expired. Sign in again." };
  if (!customerId) return { error: "A customer is required." };

  try {
    const issued = await issueCustomerPortalAccessToken(token, customerId);
    const link = `/customer-portal/access?token=${encodeURIComponent(issued.token)}`;
    return { link, expiresAt: issued.expiresAt };
  } catch (error) {
    return {
      error: actionErrorMessage(error, { action: "issueCustomerPortalLinkAction", customerId }, { fallbackMessage: "The customer portal link could not be created." }),
    };
  }
}

/**
 * In-app project message send (portal side, dark behind
 * PROJECT_MESSAGING_ENABLED — the API 404s while off). Uses the portal
 * session cookie through customerPortalApiFetch; never a staff token.
 */
export async function sendPortalProjectMessageAction(formData: FormData): Promise<void> {
  const id = String(formData.get("projectId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!id || !body) redirect(`/customer-portal/projects/${id}?messageError=empty`);
  let failed = false;
  try {
    await customerPortalApiFetch(`/api/v1/customer-portal/projects/${id}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  } catch (err) {
    logActionError(err, { action: "sendPortalProjectMessageAction", projectId: id });
    failed = true;
  }
  revalidatePath(`/customer-portal/projects/${id}`);
  redirect(failed ? `/customer-portal/projects/${id}?messageError=failed` : `/customer-portal/projects/${id}?message=sent`);
}
