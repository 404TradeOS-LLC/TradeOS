/**
 * Athena actuals learning (Q4) web client contract.
 *
 * The capability is dark behind ATHENA_ACTUALS_LEARNING_ENABLED
 * (server-side). Org default is ON once enabled — including existing
 * beta orgs (Billy override 2026-12-23) — so the notice, equal-weight
 * opt-out, Settings toggle, and "Forget my pricing history" ship in
 * the same release as any flag flip, never after it. Notice copy is
 * served by the backend (single source, versioned); this module only
 * validates shapes and decides visibility. Suggestions are ask-first:
 * a suggestion that does not carry the exact label, requiresAccept,
 * and silentApply:false is refused client-side too (defense in depth),
 * and cold-start (<3 confirmed jobs) is silence.
 */

export const ACTUALS_SUGGESTION_LABEL = "Your history — confirm before quoting";
export const ACTUALS_MIN_JOBS = 3;
export const ACTUALS_LEARNING_PATH = "/settings/athena-learning";

export interface ActualsNoticeCopy {
  version: string;
  existingOrg: {
    heading: string;
    body: string[];
    keepOnAction: string;
    turnOffAction: string;
  };
  settings: {
    heading: string;
    toggleLabel: string;
    forgetAction: string;
    body: string[];
  };
  closeout: {
    heading: string;
    body: string;
    completeAction: string;
    notYetAction: string;
    excludeAction: string;
  };
  suggestionLabel: string;
}

export interface ActualsStatus {
  enabledInEnvironment: boolean;
  orgEnabled: boolean;
  noticeOwed: boolean;
  notice: ActualsNoticeCopy;
  acknowledgement: {
    noticeVersion: string;
    acknowledgedAt: string;
    acknowledgedBy: string;
    choice: "keep_on" | "turn_off";
  } | null;
  confirmedJobs: number;
  minJobs: number;
  suggestionsReady: boolean;
  excludedJobCount: number;
  confirmedJobIds: string[];
  excludedJobIds: string[];
}

export interface ActualsMarkupSuggestion {
  kind: "pricing.markup_habit";
  suggestedPct: number;
  basis: string;
  label: string;
  sampleJobs: number;
  requiresAccept: true;
  silentApply: false;
}

export interface ActualsVarianceHeadsUp {
  costType: string;
  kind: "variance" | "unestimated";
  medianVariancePct: number | null;
  sampleJobs: number;
  basis: string;
  label: string;
  requiresAccept: true;
  silentApply: false;
}

export interface ActualsSuggestions {
  label: string;
  confirmedJobs: number;
  minJobs: number;
  markup: ActualsMarkupSuggestion | null;
  varianceHeadsUps: ActualsVarianceHeadsUp[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseNotice(value: unknown): ActualsNoticeCopy | null {
  if (!isRecord(value) || typeof value.version !== "string") return null;
  const { existingOrg, settings, closeout } = value;
  if (!isRecord(existingOrg) || !isRecord(settings) || !isRecord(closeout)) return null;
  if (
    typeof existingOrg.heading !== "string" ||
    !isStringArray(existingOrg.body) ||
    typeof existingOrg.keepOnAction !== "string" ||
    typeof existingOrg.turnOffAction !== "string" ||
    typeof settings.heading !== "string" ||
    typeof settings.toggleLabel !== "string" ||
    typeof settings.forgetAction !== "string" ||
    !isStringArray(settings.body) ||
    typeof closeout.heading !== "string" ||
    typeof closeout.body !== "string" ||
    typeof closeout.completeAction !== "string" ||
    typeof closeout.notYetAction !== "string" ||
    typeof closeout.excludeAction !== "string" ||
    value.suggestionLabel !== ACTUALS_SUGGESTION_LABEL
  ) {
    return null;
  }
  return value as unknown as ActualsNoticeCopy;
}

export function parseActualsStatus(value: unknown): ActualsStatus | null {
  if (!isRecord(value)) return null;
  const notice = parseNotice(value.notice);
  if (!notice) return null;
  if (
    typeof value.enabledInEnvironment !== "boolean" ||
    typeof value.orgEnabled !== "boolean" ||
    typeof value.noticeOwed !== "boolean" ||
    typeof value.suggestionsReady !== "boolean" ||
    !Number.isSafeInteger(value.confirmedJobs) ||
    !Number.isSafeInteger(value.minJobs) ||
    !Number.isSafeInteger(value.excludedJobCount) ||
    !isStringArray(value.confirmedJobIds) ||
    !isStringArray(value.excludedJobIds)
  ) {
    return null;
  }
  const ack = value.acknowledgement;
  if (
    ack !== null &&
    (!isRecord(ack) ||
      typeof ack.noticeVersion !== "string" ||
      typeof ack.acknowledgedAt !== "string" ||
      typeof ack.acknowledgedBy !== "string" ||
      (ack.choice !== "keep_on" && ack.choice !== "turn_off"))
  ) {
    return null;
  }
  return { ...(value as unknown as ActualsStatus), notice };
}

/** Ask-first contract, enforced again on the client before rendering. */
function isAskFirst(value: Record<string, unknown>): boolean {
  return (
    value.label === ACTUALS_SUGGESTION_LABEL &&
    value.requiresAccept === true &&
    value.silentApply === false &&
    Number.isSafeInteger(value.sampleJobs) &&
    (value.sampleJobs as number) >= ACTUALS_MIN_JOBS &&
    typeof value.basis === "string" &&
    value.basis.length > 0
  );
}

export function parseActualsSuggestions(value: unknown): ActualsSuggestions | null {
  if (!isRecord(value) || value.label !== ACTUALS_SUGGESTION_LABEL) return null;
  if (!Number.isSafeInteger(value.confirmedJobs) || !Number.isSafeInteger(value.minJobs)) return null;
  // Cold-start silence: below the floor nothing may surface, even if a
  // (buggy or stale) payload carries suggestions.
  const coldStart = (value.confirmedJobs as number) < ACTUALS_MIN_JOBS;
  let markup: ActualsMarkupSuggestion | null = null;
  if (!coldStart && isRecord(value.markup) && isAskFirst(value.markup)) {
    const pct = value.markup.suggestedPct;
    if (value.markup.kind === "pricing.markup_habit" && typeof pct === "number" && Number.isFinite(pct) && pct > 0) {
      markup = value.markup as unknown as ActualsMarkupSuggestion;
    }
  }
  const varianceHeadsUps: ActualsVarianceHeadsUp[] = [];
  if (!coldStart && Array.isArray(value.varianceHeadsUps)) {
    for (const item of value.varianceHeadsUps) {
      if (
        isRecord(item) &&
        isAskFirst(item) &&
        typeof item.costType === "string" &&
        (item.kind === "variance" || item.kind === "unestimated") &&
        (item.medianVariancePct === null ||
          (typeof item.medianVariancePct === "number" && Number.isFinite(item.medianVariancePct)))
      ) {
        varianceHeadsUps.push(item as unknown as ActualsVarianceHeadsUp);
      }
    }
  }
  return {
    label: ACTUALS_SUGGESTION_LABEL,
    confirmedJobs: value.confirmedJobs as number,
    minJobs: value.minJobs as number,
    markup,
    varianceHeadsUps,
  };
}

/**
 * Existing-org notice: only once the environment flag is on (dark =
 * no notice, no capture) and until the current copy version is
 * acknowledged. Acknowledgement records version + actor + choice
 * server-side; both actions are equal weight.
 */
export function actualsNoticeVisible(status: ActualsStatus | null): boolean {
  return status !== null && status.enabledInEnvironment && status.noticeOwed;
}

/** Closeout prompt: only while capture can actually run. */
export function actualsCloseoutPromptVisible(status: ActualsStatus | null): boolean {
  return status !== null && status.enabledInEnvironment && status.orgEnabled;
}

/** Settings progress line; the one place cold-start progress shows. */
export function actualsProgressText(status: ActualsStatus): string {
  if (!status.enabledInEnvironment) {
    return "Athena learning is not enabled in this environment yet. Your on/off choice and any learned history below still apply.";
  }
  if (!status.orgEnabled) {
    return "Learning is off for your organization. Turning it off stopped new capture; history already learned stays until you forget it.";
  }
  if (status.confirmedJobs < status.minJobs) {
    return `${status.confirmedJobs} of ${status.minJobs} completed jobs needed before markup suggestions. Athena stays silent until then.`;
  }
  return `Learning from ${status.confirmedJobs} confirmed completed jobs. Suggestions are ask-first and labelled "${ACTUALS_SUGGESTION_LABEL}".`;
}
