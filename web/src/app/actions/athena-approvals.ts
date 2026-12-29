"use server";

import { revalidatePath } from "next/cache";
import { reviewAthenaApproval } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

// Review only. The manual "submit approval request" form was cut in the
// Dec 27 operator cleanup: approvals are submitted by the Athena kernel
// when an action needs review, not typed in by an operator. The backend
// submission route is unchanged.
export async function reviewAthenaApprovalAction(formData: FormData): Promise<void> {
  const token = await getSessionToken();
  if (!token) {
    throw new Error("You need to be signed in to review Athena approvals.");
  }

  const approvalId = formData.get("approvalId");
  const decision = formData.get("decision");
  if (typeof approvalId !== "string" || approvalId.trim().length === 0) {
    throw new Error("approvalId is required");
  }
  if (typeof decision !== "string" || decision.trim().length === 0) {
    throw new Error("decision is required");
  }

  await reviewAthenaApproval(token, approvalId.trim(), decision.trim() as "grant" | "deny");
  revalidatePath("/athena/approvals");
}
