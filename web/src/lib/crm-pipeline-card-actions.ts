/**
 * In-card CRM pipeline actions (dark TARGET slice, 2026-12-30).
 *
 * Figma frames 653:2362 / 653:2500 ("CRM / Pipeline Action", relabelled
 * AS-BUILT PARTIAL — derived pipeline on main; in-card actions TARGET)
 * specify: "Moving a card previews the real lifecycle action before
 * commit. Moving a card must execute the real underlying
 * lifecycle/action—not write a separate CRM stage."
 *
 * This module is the pure half of that contract: the dark gate plus the
 * per-lane action descriptors (label + preview copy + the existing
 * endpoint the server action will call). No action here stores a CRM
 * stage, sends anything to a customer, or touches money:
 *
 * - qualify          -> POST  /api/v1/projects/:id/qualify   (crm.write)
 * - start-estimating -> PATCH /api/v1/projects/:id/status    (crm.write)
 * - create-estimate  -> POST  /api/v1/estimates             (crm.write)
 * - mark-awarded     -> PATCH /api/v1/projects/:id/status    (crm.write)
 * - add-follow-up    -> POST  /api/v1/projects/:id/tasks    (crm.write)
 * - start-work       -> PATCH /api/v1/projects/:id/status    (crm.write)
 * - schedule-visit / open-proposal are plain links into the existing
 *   Project workspace surfaces; they mutate nothing.
 *
 * The backend re-checks permission (crm.write) and tenant scope on every
 * call, and the status endpoint re-checks the canonical transition table,
 * so a stale card fails closed with a fixed notice instead of forcing a
 * move. Proposal sending/acceptance is deliberately NOT an in-card
 * action: sending stays on the proposal surface, and Awarded normally
 * arrives through customer acceptance (the manual mark-awarded preview
 * says so).
 *
 * Gate: explicit opt-in only, and never in production. The production
 * fence is host-independent (same pattern as field-target-config.ts): it
 * trips on Vercel's production env OR an explicit
 * TRADEOS_ENVIRONMENT=production marker, so moving serving to Render
 * (where VERCEL_ENV is unset) cannot silently enable this surface.
 * Gate off = zero behavior change: no extra reads, no card controls, and
 * the server action refuses before touching the API. Production
 * enablement is a separate founder call after staging proof.
 */

import type { PipelineStage } from "../components/crm/crm-pipeline-model.ts";

export function isCrmPipelineCardActionsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.CRM_PIPELINE_CARD_ACTIONS_ENABLED !== "true") return false;
  if (env.VERCEL_ENV === "production") return false;
  if (env.TRADEOS_ENVIRONMENT === "production") return false;
  return true;
}

export type PipelineCardActionId =
  | "qualify"
  | "schedule-visit"
  | "start-estimating"
  | "create-estimate"
  | "mark-awarded"
  | "add-follow-up"
  | "open-proposal"
  | "start-work";

export interface PipelineCardAction {
  id: PipelineCardActionId;
  label: string;
  /** Move-preview copy shown before commit (Figma: preview, then commit). */
  preview: string;
  /** "commit" runs the server action; "link" only navigates. */
  kind: "commit" | "link";
  /** Confirm-button label for commit actions. */
  confirmLabel?: string;
  /** Destination for link actions. */
  href?: string;
}

export interface PipelineCardActionInput {
  stage: PipelineStage;
  projectId: string;
  projectStatus: string;
  /** Newest proposal for the project, when the lane derivation has one. */
  proposalId?: string | null;
}

/**
 * Actions offered inside a pipeline card for its derived lane. The lane
 * is derived (crm-pipeline-model.ts), never stored, so every action maps
 * to the canonical record that owns the next step. At most two actions
 * per card: the next lifecycle step first.
 */
export function pipelineCardActions(input: PipelineCardActionInput): PipelineCardAction[] {
  const { stage, projectId, projectStatus, proposalId } = input;
  switch (stage) {
    case "lead":
      return [
        {
          id: "qualify",
          label: "Qualify lead",
          preview:
            "Stamps this lead qualified (budget, timeline, and source stay as recorded) and moves the card to Qualified. Project status stays Lead; nothing is sent to the customer.",
          kind: "commit",
          confirmLabel: "Qualify",
        },
      ];
    case "qualified":
      return [
        {
          id: "schedule-visit",
          label: "Schedule Site Visit",
          preview:
            "Opens the Project workspace Site Visits section to pick a time. A captured visit moves the card to Ready to Estimate.",
          kind: "link",
          href: `/projects/${projectId}#project-site-visits`,
        },
        {
          id: "start-estimating",
          label: "Start estimating",
          preview:
            "Sets Project status from Lead to Estimating and moves the card to Estimating, skipping the Site Visit milestone. No estimate or proposal is created or sent.",
          kind: "commit",
          confirmLabel: "Start estimating",
        },
      ];
    case "ready":
      return [
        {
          id: "create-estimate",
          label: "Create estimate",
          preview:
            "Creates a draft estimate on this Project and opens it. The card stays in Ready to Estimate until a proposal is sent; nothing is sent to the customer.",
          kind: "commit",
          confirmLabel: "Create draft estimate",
        },
        ...(projectStatus === "lead"
          ? [
              {
                id: "start-estimating" as const,
                label: "Start estimating",
                preview:
                  "Sets Project status from Lead to Estimating. The card stays in Ready to Estimate (visit captured, no proposal yet) until a proposal is sent.",
                kind: "commit" as const,
                confirmLabel: "Start estimating",
              },
            ]
          : []),
      ];
    case "estimating":
      return [
        {
          id: "create-estimate",
          label: "Create estimate",
          preview:
            "Creates another draft estimate on this Project and opens it. Existing estimates and proposals are untouched; nothing is sent to the customer.",
          kind: "commit",
          confirmLabel: "Create draft estimate",
        },
        {
          id: "mark-awarded",
          label: "Mark awarded",
          preview:
            "Sets Project status from Estimating to Awarded without a proposal acceptance on record. Use only when the customer awarded the work outside TradeOS; the normal path is proposal acceptance.",
          kind: "commit",
          confirmLabel: "Mark awarded",
        },
      ];
    case "proposal":
      return [
        {
          id: "add-follow-up",
          label: "Add follow-up",
          preview:
            "Adds an open Project Task, \"Follow up on proposal\", so it appears in Follow-ups above. It does not message the customer or change the proposal.",
          kind: "commit",
          confirmLabel: "Add follow-up task",
        },
        ...(proposalId
          ? [
              {
                id: "open-proposal" as const,
                label: "Open proposal",
                preview:
                  "Opens the sent proposal in the Project workspace. Sending, revising, and acceptance stay on that surface.",
                kind: "link" as const,
                href: `/projects/${projectId}/proposals/${proposalId}`,
              },
            ]
          : []),
      ];
    case "awarded":
      return [
        {
          id: "start-work",
          label: "Start work",
          preview:
            "Sets Project status from Awarded to Active. The card leaves the pre-job pipeline; the Project continues in Projects and Dispatch.",
          kind: "commit",
          confirmLabel: "Start work",
        },
      ];
  }
}

/** Fixed notice copy for the /crm return trip; raw API errors never echo. */
export const PIPELINE_CARD_ACTION_NOTICES: Record<string, string> = {
  done: "Pipeline action saved. Lanes re-derive from the updated records.",
  transition:
    "That move is no longer available for this Project — its status changed since the card loaded. Lanes show the current records.",
  failed: "That pipeline action could not be saved. Nothing was changed; try again from the card.",
  disabled: "In-card pipeline actions are not enabled.",
};

export function pipelineCardActionNotice(code: string | undefined): string | null {
  if (!code) return null;
  return PIPELINE_CARD_ACTION_NOTICES[code] ?? null;
}
