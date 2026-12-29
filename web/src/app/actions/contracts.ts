"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { apiFetch, type Contract } from "@/lib/api";
import { actionErrorMessage } from "@/lib/action-errors";
import { getSessionToken } from "@/lib/session";
import { customerPortalApiFetch } from "@/lib/customer-portal-session";
import { FormActionState } from "./customers";

export async function createContractAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const proposalId = String(formData.get("proposalId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");

  let contract: Contract;
  try {
    contract = await apiFetch<Contract>("/api/v1/contracts", {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ proposalId }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "createContractAction", proposalId, projectId }) };
  }

  revalidatePath(`/projects/${projectId}/proposals/${proposalId}`);
  redirect(`/projects/${projectId}/contracts/${contract.id}`);
}

export async function signContractAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const id = String(formData.get("contractId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const signerName = String(formData.get("signerName") ?? "").trim();
  const signerEmail = String(formData.get("signerEmail") ?? "").trim();
  const signatureDataUrl = String(formData.get("signatureDataUrl") ?? "").trim();
  const portal = String(formData.get("portal") ?? "") === "true";
  const customerPresentAttested = String(formData.get("customerPresentAttested") ?? "") === "true";
  const token = portal ? null : await getSessionToken();
  const requestHeaders = await headers();
  const forwardedFor = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
  const signatureIpReported = forwardedFor || requestHeaders.get("x-real-ip") || undefined;
  const signatureUserAgentReported = requestHeaders.get("user-agent") || undefined;

  if (!signerName) return { error: "Signer name is required." };
  if (!portal && !customerPresentAttested) {
    return { error: "Attest that the customer is present and signing in person, or use the customer portal link instead." };
  }
  if (!portal && !signatureDataUrl) {
    return { error: "A drawn signature from the customer is required." };
  }

  try {
    const request = {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({
        signerName,
        signerEmail: portal ? undefined : signerEmail || undefined,
        signatureDataUrl: signatureDataUrl || undefined,
        // Portal: reported signer metadata. Staff in-person: explicit
        // customer-present attestation instead — staff IP/UA is not
        // the signer's and is never sent as such.
        ...(portal
          ? { signatureIpReported, signatureUserAgentReported }
          : { customerPresentAttested: true }),
      }),
    };
    if (portal) {
      await customerPortalApiFetch(`/api/v1/customer-portal/contracts/${id}/sign`, { method: request.method, body: request.body });
    } else {
      await apiFetch(`/api/v1/contracts/${id}/sign`, request);
    }
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "signContractAction", contractId: id, projectId }, { passthroughErrorMessage: true }) };
  }

  revalidatePath(`/projects/${projectId}/contracts/${id}`);
  if (portal) {
    redirect(`/customer-portal/contracts/${id}`);
  }
  redirect(`/projects/${projectId}/contracts/${id}`);
}

export async function voidContractAction(_prev: FormActionState, formData: FormData): Promise<FormActionState> {
  const token = await getSessionToken();
  const id = String(formData.get("contractId") ?? "");
  const projectId = String(formData.get("projectId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();

  if (reason.length < 3 || reason.length > 500) {
    return { error: "Provide a reason (3-500 characters) for voiding this contract." };
  }

  try {
    await apiFetch(`/api/v1/contracts/${id}/void`, {
      method: "POST",
      token: token ?? undefined,
      body: JSON.stringify({ reason }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "voidContractAction", contractId: id, projectId }, { passthroughErrorMessage: true }) };
  }

  revalidatePath(`/projects/${projectId}/contracts/${id}`);
  redirect(`/projects/${projectId}/contracts/${id}`);
}
