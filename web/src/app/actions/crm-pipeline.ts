"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { apiFetch, ApiClientError, type Estimate } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { logActionError } from "@/lib/action-errors";
import {
  isCrmPipelineCardActionsEnabled,
  type PipelineCardActionId,
} from "@/lib/crm-pipeline-card-actions";

/**
 * In-card CRM pipeline actions (dark, CRM_PIPELINE_CARD_ACTIONS_ENABLED).
 *
 * Every commit reuses the existing lifecycle endpoint that owns the move
 * (qualify / project status / estimate create / project task create), so
 * permission (crm.write), tenant scope, RLS, and the canonical transition
 * table are enforced by the backend exactly as on the Project workspace.
 * No CRM stage is stored, nothing is sent to a customer, and no money
 * moves. The gate is re-checked here, server-side, before any API call:
 * a forged form post while the flag is off changes nothing.
 */

const COMMIT_ACTIONS: ReadonlySet<string> = new Set<PipelineCardActionId>([
  "qualify",
  "start-estimating",
  "create-estimate",
  "mark-awarded",
  "add-follow-up",
  "start-work",
]);

export async function pipelineCardActionAction(formData: FormData): Promise<void> {
  if (!isCrmPipelineCardActionsEnabled()) {
    redirect("/crm?pipelineAction=disabled");
  }

  const projectId = String(formData.get("projectId") ?? "");
  const actionId = String(formData.get("actionId") ?? "");
  if (!projectId || !COMMIT_ACTIONS.has(actionId)) {
    redirect("/crm?pipelineAction=failed");
  }

  const token = await getSessionToken();
  if (!token) {
    redirect("/crm?pipelineAction=failed");
  }

  let notice: "done" | "transition" | "failed" = "done";
  let estimateId: string | null = null;
  try {
    switch (actionId as PipelineCardActionId) {
      case "qualify":
        await apiFetch(`/api/v1/projects/${projectId}/qualify`, {
          method: "POST",
          token,
          body: JSON.stringify({}),
        });
        break;
      case "start-estimating":
      case "mark-awarded":
      case "start-work": {
        const status =
          actionId === "start-estimating"
            ? "estimating"
            : actionId === "mark-awarded"
              ? "awarded"
              : "active";
        await apiFetch(`/api/v1/projects/${projectId}/status`, {
          method: "PATCH",
          token,
          body: JSON.stringify({ status }),
        });
        break;
      }
      case "create-estimate": {
        const estimate = await apiFetch<Estimate>("/api/v1/estimates", {
          method: "POST",
          token,
          body: JSON.stringify({ projectId }),
        });
        estimateId = estimate.id;
        break;
      }
      case "add-follow-up":
        await apiFetch(`/api/v1/projects/${projectId}/tasks`, {
          method: "POST",
          token,
          body: JSON.stringify({ title: "Follow up on proposal", priority: "medium" }),
        });
        break;
      default:
        notice = "failed";
    }
  } catch (err) {
    // A 409 is the canonical transition/qualification table refusing a
    // stale card; anything else leaves a server record. The notice copy
    // is fixed per code — raw API messages never echo through the URL.
    logActionError(err, { action: "pipelineCardActionAction", projectId });
    notice = err instanceof ApiClientError && err.status === 409 ? "transition" : "failed";
  }

  revalidatePath("/crm");
  revalidatePath(`/projects/${projectId}`);
  if (notice === "done" && estimateId) {
    redirect(`/projects/${projectId}/estimates/${estimateId}`);
  }
  redirect(`/crm?pipelineAction=${notice}#pipeline`);
}
