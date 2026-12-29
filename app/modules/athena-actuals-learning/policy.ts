// Athena actuals learning (Q4) — consent/default policy.
//
// Design: docs approved by Billy 2026-12-23 (confirmed-closeout capture
// only; tenant-isolated facts + profile aggregates in governed
// athena-memory, no parallel system; ask-first surfacing; markup habit
// as third prompt option; label "Your history — confirm before
// quoting"; never silent-apply; cold-start silence under 3 jobs;
// S048 deletion). Billy overrides 2026-12-23: learning DEFAULT ON,
// including existing beta orgs, with notice copy shipping in the
// enablement release, a recorded acknowledgement, an equal-weight
// opt-out, and "Forget my pricing history" in the same release.
//
// Dark handling: the whole capability is behind
// ATHENA_ACTUALS_LEARNING_ENABLED (default OFF, exact "true" only,
// same posture as ATHENA_CONVERSATIONS_ENABLED / ATHENA_VOICE_ENABLED).
// Default-ON is the *org* default once the flag is enabled in an
// environment; it is never a reason to enable the flag. Status,
// opt-out, and forget stay reachable while dark so an org can always
// see and delete what exists; capture and profile recomputation do not
// run while dark.

export const ACTUALS_LEARNING_FLAG = "ATHENA_ACTUALS_LEARNING_ENABLED";

export function isActualsLearningEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ACTUALS_LEARNING_FLAG] === "true";
}

/** Cold-start floor: below this many confirmed jobs Athena stays silent. */
export const ACTUALS_MIN_JOBS = 3;

/** D2-style label carried by every history-based suggestion, always. */
export const ACTUALS_SUGGESTION_LABEL = "Your history — confirm before quoting";

/** Governed athena-memory kinds for profile aggregates (org scope). */
export const ACTUALS_PROFILE_KINDS = {
  markupHabit: "pricing.markup_habit",
  supplierHabits: "pricing.supplier_habits",
  variancePrefix: "pricing.variance.",
} as const;

export function actualsVarianceKind(costType: string): string {
  return `${ACTUALS_PROFILE_KINDS.variancePrefix}${costType}`;
}

export function isActualsProfileKind(kind: string): boolean {
  return (
    kind === ACTUALS_PROFILE_KINDS.markupHabit ||
    kind === ACTUALS_PROFILE_KINDS.supplierHabits ||
    kind.startsWith(ACTUALS_PROFILE_KINDS.variancePrefix)
  );
}

/**
 * Notice copy version. Bump when the shipped wording changes; the
 * acknowledgement record stores the version the actor actually saw.
 * Wording below is the 2026-12-23 consent copy (existing-org §2 +
 * Settings §3 + closeout §4 + label §5), approved by Billy as
 * written 2026-12-25. Any wording edit bumps the version and needs
 * re-approval; enablement still waits on staging proof.
 */
export const ACTUALS_NOTICE_VERSION = "2026-12-23.1";

export const ACTUALS_NOTICE_COPY = {
  version: ACTUALS_NOTICE_VERSION,
  existingOrg: {
    heading: "New: Athena learns from your finished jobs — it's on, and you control it",
    body: [
      "Athena now remembers how your completed jobs actually went — markup you charged, estimate-vs-actual variance, categories you forget, suppliers you use — and may suggest from that history when you estimate. Suggestions are ask-first, show their basis, and are never applied silently. Your data teaches only your Athena; nothing is shared across organizations.",
      'Learning is on for your organization by default. You can turn it off anytime in Settings → Athena learning, skip individual jobs at closeout, or delete the learned history entirely with "Forget my pricing history."',
    ],
    // Equal visual weight is a build requirement, not a styling hint:
    // both actions ship same size, one tap each.
    keepOnAction: "Got it — keep learning on",
    turnOffAction: "Turn learning off",
  },
  settings: {
    heading: "Athena learning",
    toggleLabel: "Learn from my completed jobs",
    forgetAction: "Forget my pricing history",
    body: [
      'When a job closes and you confirm its costs are fully recorded, Athena remembers the markup you charged, how actual costs compared to your estimate by category, categories that were spent but not estimated, and the suppliers you buy from. When you estimate, Athena may suggest from that history — always labelled "Your history — confirm before quoting," always showing the jobs behind it, and never applied without your tap.',
      "Learning is isolated to your organization. It is never shared with or compared against other contractors, never used for per-customer pricing, and never scores individual crew members. Demo and test records never teach Athena anything.",
      'Turning learning off stops new capture immediately. It does not delete what Athena already learned — use "Forget my pricing history" for that. Learned history is also deleted on request, or 90 days after the beta ends, per the beta data terms.',
    ],
  },
  closeout: {
    heading: "Are this job's costs fully recorded?",
    body: "Athena learns from finished jobs only when you confirm the costs are complete — missing receipts would teach it the wrong lesson.",
    completeAction: "Yes, costs are complete",
    notYetAction: "Not yet",
    excludeAction: "Don't learn from this job",
  },
  suggestionLabel: ACTUALS_SUGGESTION_LABEL,
} as const;

export type ActualsNoticeChoice = "keep_on" | "turn_off";

export interface ActualsAcknowledgement {
  noticeVersion: string;
  acknowledgedAt: string;
  acknowledgedBy: string;
  choice: ActualsNoticeChoice;
}

/**
 * Org-level consent state, stored under
 * OrganizationSettings.settingsJson.athenaActualsLearning. The settings
 * merge preserves unknown keys, so a normal Settings save never wipes
 * this record. Absent `enabled` means DEFAULT ON (Billy override,
 * including existing beta orgs) — only an explicit false opts out.
 */
export interface ActualsConsentState {
  enabled?: boolean;
  acknowledgement?: ActualsAcknowledgement;
  /** Per-job permanent exclusions ("Don't learn from this job"). */
  excludedJobIds?: string[];
}

export const ACTUALS_CONSENT_SETTINGS_KEY = "athenaActualsLearning";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseActualsConsentState(settingsJson: unknown): ActualsConsentState {
  if (!isRecord(settingsJson)) return {};
  const raw = settingsJson[ACTUALS_CONSENT_SETTINGS_KEY];
  if (!isRecord(raw)) return {};
  const state: ActualsConsentState = {};
  if (typeof raw.enabled === "boolean") state.enabled = raw.enabled;
  if (isRecord(raw.acknowledgement)) {
    const ack = raw.acknowledgement;
    if (
      typeof ack.noticeVersion === "string" &&
      typeof ack.acknowledgedAt === "string" &&
      typeof ack.acknowledgedBy === "string" &&
      (ack.choice === "keep_on" || ack.choice === "turn_off")
    ) {
      state.acknowledgement = {
        noticeVersion: ack.noticeVersion,
        acknowledgedAt: ack.acknowledgedAt,
        acknowledgedBy: ack.acknowledgedBy,
        choice: ack.choice,
      };
    }
  }
  if (Array.isArray(raw.excludedJobIds)) {
    state.excludedJobIds = raw.excludedJobIds.filter((id): id is string => typeof id === "string");
  }
  return state;
}

/** Default ON: only an explicit opt-out turns learning off. */
export function resolveActualsOrgEnabled(state: ActualsConsentState): boolean {
  return state.enabled !== false;
}

/** Notice is owed until the current version is acknowledged. */
export function actualsNoticeOwed(state: ActualsConsentState): boolean {
  return state.acknowledgement?.noticeVersion !== ACTUALS_NOTICE_VERSION;
}

export function mergeActualsConsentState(
  settingsJson: unknown,
  patch: Partial<ActualsConsentState>,
): Record<string, unknown> {
  const base = isRecord(settingsJson) ? { ...settingsJson } : {};
  const current = parseActualsConsentState(settingsJson);
  base[ACTUALS_CONSENT_SETTINGS_KEY] = { ...current, ...patch };
  return base;
}

/**
 * Synthetic/demo detection (defense in depth alongside the stored
 * is_synthetic flag): clearly synthetic records never teach. Mirrors
 * the Dec 20 synthetic definition — example.com, 555 numbers,
 * "Demo — " prefixed names.
 */
export function isSyntheticActualsSubject(input: {
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  projectName?: string | null;
  jobTitle?: string | null;
}): boolean {
  const email = (input.customerEmail ?? "").trim().toLowerCase();
  if (email.endsWith("@example.com") || email.endsWith(".example.com")) return true;
  const phoneDigits = (input.customerPhone ?? "").replace(/\D/g, "");
  if (/55501\d\d$/.test(phoneDigits) || phoneDigits.includes("555010")) return true;
  for (const name of [input.customerName, input.projectName, input.jobTitle]) {
    if (name && /^\s*demo\s*[—-]/i.test(name)) return true;
  }
  return false;
}
