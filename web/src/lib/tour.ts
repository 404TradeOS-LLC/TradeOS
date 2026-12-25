/**
 * S101 guided first-run tour — client definition and copy.
 *
 * Look mode only (founder decision D3, 2026-12-21): the tour navigates to
 * real surfaces and explains them; it never creates, sends, or mutates
 * anything. The only writes are the user's own tour-state row. No seeded
 * customers, amounts, or statuses — record-scoped steps teach from the
 * real doorway (projects list / dispatch board) when the tenant has no
 * record to anchor to, and a missing anchor degrades to a centered card.
 *
 * Step ids/routes/anchors mirror `app/modules/tours/types.ts` (the server
 * validates step ids against its copy); a contract test keeps them equal.
 * The deposit-schedule step activated with S102 (#1604) and anchors to
 * the Settings payment-schedule defaults; all eight steps run. Copy is
 * contractor-plain, names the next real action, and
 * the estimate step showcases Costbook provenance/staleness labels and
 * Athena scope-to-estimate — never typed totals.
 */

export type TourStatus =
  | "not_started"
  | "in_progress"
  | "skipped"
  | "completed"
  | "dismissed";

export interface TourState {
  orgId: string;
  userId: string;
  tourKey: string;
  tourVersion: number;
  status: TourStatus;
  currentStep: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  /** Server-computed dashboard offer (D1/D2/D4). */
  offer: "start" | "resume" | null;
}

export interface TourStep {
  id: string;
  route: string;
  anchor: string;
  active: boolean;
  title: string;
  body: string;
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "welcome",
    route: "/dashboard",
    anchor: "tour-welcome",
    active: true,
    title: "The whole loop in about 90 seconds",
    body: "Estimate, proposal, invoice, job — this tour walks the money loop on your real screens. Nothing gets created or sent, and you can skip anytime.",
  },
  {
    id: "project",
    route: "/projects",
    anchor: "tour-project",
    active: true,
    title: "Everything starts from a project",
    body: "Estimates, proposals, invoices, and jobs all hang off a project and its customer. When you're ready, your first one starts here with Add project.",
  },
  {
    id: "estimate-costbook",
    route: "/estimates",
    anchor: "tour-estimate-costbook",
    active: true,
    title: "Estimates priced from Costbook, not typed totals",
    body: "Estimate lines pull supplier pricing from Costbook with its source and freshness shown. A stale or unverified price is labelled \u201cunverified \u2014 reference data, confirm before quoting\u201d, so you always know what a number rests on.",
  },
  {
    id: "athena-scope",
    route: "/athena",
    anchor: "tour-athena-scope",
    active: true,
    title: "Athena drafts from your scope",
    body: "Describe the job in plain words and Athena drafts scoped estimate lines, asks when something is underspecified, and shows its math. You review and edit — nothing auto-sends.",
  },
  {
    id: "proposal-send",
    route: "/projects",
    anchor: "tour-proposal-send",
    active: true,
    title: "Proposals go out through the real send path",
    body: "A proposal is the customer-facing document, built from your estimate. Sending freezes a verified snapshot and the customer accepts in the portal with a signature. This tour never presses Send — when you do, it runs the genuine gated flow.",
  },
  {
    id: "deposit-schedule",
    route: "/settings",
    anchor: "tour-deposit-schedule",
    active: true,
    title: "Deposit and payment schedule",
    body: "Set your usual deposit and milestone schedule here once; new proposals start prefilled with it for you to review — nothing is applied to a customer proposal unseen. On acceptance the schedule carries into the project's billing plan.",
  },
  {
    id: "invoice-payments",
    route: "/projects",
    anchor: "tour-invoice-payments",
    active: true,
    title: "Invoice and record payments as they land",
    body: "Invoices bill against the accepted proposal from inside the project. Record each payment when it arrives; the customer portal shows rounded dollars while your ledger stays cent-exact.",
  },
  {
    id: "job",
    route: "/dispatch",
    anchor: "tour-job",
    active: true,
    title: "Acceptance hands off to the job",
    body: "Dispatch is where scheduled work, crew, and field execution live, through closeout and warranty. That's the loop — estimate to paid job, all in one record.",
  },
] as const;

export function activeTourSteps(): TourStep[] {
  return TOUR_STEPS.filter((step) => step.active);
}

/** Index of a saved resume step within the active definition. An unknown
 *  or newly-inactive id resumes at the first step rather than breaking. */
export function tourStepIndex(stepId: string | null): number {
  const index = activeTourSteps().findIndex((step) => step.id === stepId);
  return index >= 0 ? index : 0;
}

export function tourProgressLabel(index: number): string {
  return `${index + 1} of ${activeTourSteps().length}`;
}

/** Session flag: the overlay only auto-opens in the tab/session where the
 *  user pressed Start/Resume/Relaunch. A reload mid-tour surfaces the
 *  quiet resume banner instead of a surprise overlay. */
export const TOUR_ACTIVE_SESSION_KEY = "tradeos-tour-active";
export const TOUR_RELAUNCH_EVENT = "tradeos-tour-relaunch";
