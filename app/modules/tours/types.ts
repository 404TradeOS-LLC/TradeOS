/**
 * S101 guided first-run tour — shared definition and state types.
 *
 * The tour is a per-user, look-mode coach-mark walk over the live app
 * (estimate -> proposal -> invoice -> job). It is a different layer from
 * the org-level onboarding wizard (`app/modules/onboarding`): the wizard
 * is setup, done once per company; the tour is orientation, offered once
 * per user per org. Finishing or skipping one never marks the other done.
 *
 * Founder decisions (2026-12-21, all design recommendations approved):
 * - D1 offer surface: non-blocking dashboard banner, never an auto-start
 *   overlay.
 * - D2 wizard handoff: the tour offer waits while the org onboarding
 *   wizard is in progress.
 * - D3 look mode only in v1: the tour navigates and explains; it never
 *   creates, sends, or mutates anything (zero-mutation rule — the only
 *   writes are to the user's own UserTourState row).
 * - D4 version re-offer: never. A skipped/completed/dismissed user is not
 *   re-offered the tour, including after a tourVersion bump.
 * - D5 re-launch home: Settings -> Help.
 * - D6 eight steps as mapped, Athena its own step; the deposit/schedule
 *   step activated once S102 shipped (merged #1604, 2026-12-24), so all
 *   eight steps run.
 */

export const FIRST_RUN_TOUR_KEY = "first-run";

/**
 * Definition version. Increment when steps materially change (for example
 * when S102 activates the deposit-schedule step). A version bump never
 * re-offers the tour to a terminal-state user (D4); it only records which
 * definition a state row was last written against.
 */
export const FIRST_RUN_TOUR_VERSION = 2;

export type TourStatus =
  | "not_started"
  | "in_progress"
  | "skipped"
  | "completed"
  | "dismissed";

export const TOUR_STATUSES: readonly TourStatus[] = [
  "not_started",
  "in_progress",
  "skipped",
  "completed",
  "dismissed",
] as const;

/** Terminal states: no automatic offer ever again (D4). Relaunch only. */
export const TERMINAL_TOUR_STATUSES: readonly TourStatus[] = [
  "skipped",
  "completed",
  "dismissed",
] as const;

export interface TourStepDefinition {
  /** Stable step id — never an array index, so inserting a step later
   *  (the S102 deposit step) cannot corrupt a saved resume point. */
  id: string;
  /** Real route the step navigates to before anchoring. */
  route: string;
  /** `data-tour` attribute value of the anchor element on that route.
   *  A missing anchor degrades to a centered card (never a dead end). */
  anchor: string;
  /** Inactive steps stay in the definition (stable ids/order) but are
   *  excluded from the running tour until their feature ships. */
  active: boolean;
}

/**
 * The eight mapped steps (spec section 4). Step 6 (deposit & schedule)
 * points at the S102 payment-schedule defaults in Settings — the
 * tenant-universal S102 surface (per-proposal terms are record-scoped,
 * and the tour never seeds a record to anchor to). Routes are real
 * surfaces that
 * exist for every tenant, including an empty one: record-scoped surfaces
 * (a specific proposal/invoice/job) are taught from their real doorway
 * (the projects list / dispatch board) because the tour must never seed
 * or invent a record to anchor to.
 */
export const FIRST_RUN_TOUR_STEPS: readonly TourStepDefinition[] = [
  { id: "welcome", route: "/dashboard", anchor: "tour-welcome", active: true },
  { id: "project", route: "/projects", anchor: "tour-project", active: true },
  { id: "estimate-costbook", route: "/estimates", anchor: "tour-estimate-costbook", active: true },
  { id: "athena-scope", route: "/athena", anchor: "tour-athena-scope", active: true },
  { id: "proposal-send", route: "/projects", anchor: "tour-proposal-send", active: true },
  { id: "deposit-schedule", route: "/settings", anchor: "tour-deposit-schedule", active: true },
  { id: "invoice-payments", route: "/projects", anchor: "tour-invoice-payments", active: true },
  { id: "job", route: "/dispatch", anchor: "tour-job", active: true },
] as const;

export function activeTourSteps(
  steps: readonly TourStepDefinition[] = FIRST_RUN_TOUR_STEPS,
): TourStepDefinition[] {
  return steps.filter((step) => step.active);
}

export function isActiveTourStepId(stepId: unknown): stepId is string {
  return (
    typeof stepId === "string" &&
    activeTourSteps().some((step) => step.id === stepId)
  );
}

export type TourOffer = "start" | "resume" | null;

export interface UserTourStateDTO {
  orgId: string;
  userId: string;
  tourKey: string;
  tourVersion: number;
  status: TourStatus;
  currentStep: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  /**
   * Server-computed offer for the dashboard banner (D1/D2/D4):
   * "start" for a user who has never been offered, "resume" for a paused
   * in-progress tour, null when terminal or while the org onboarding
   * wizard is still in progress.
   */
  offer: TourOffer;
}

export interface SaveTourProgressInput {
  /** Only "in_progress" (start/advance/pause) or "dismissed" (banner
   *  "No thanks") are accepted via PATCH; skip/complete/relaunch have
   *  their own endpoints. */
  status?: "in_progress" | "dismissed";
  currentStep?: string;
}
