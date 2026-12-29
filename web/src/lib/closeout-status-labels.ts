// S070 cross-workflow state continuity: the closeout status and checklist
// artifact-state labels were duplicated verbatim in the contractor project
// workspace and the customer portal, so the two surfaces could drift into
// conflicting labels for the same state. This is the single source both
// surfaces render from. Unknown values fall back to the raw status string,
// matching the previous per-surface behavior.

export const CLOSEOUT_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  ready: "Ready",
  handed_off: "Handed off",
};

export const CLOSEOUT_ARTIFACT_STATE_LABELS: Record<string, string> = {
  present: "Present",
  missing: "Missing",
  not_applicable: "Not applicable",
  warning: "Warning",
};

export function closeoutStatusLabel(status: string): string {
  return CLOSEOUT_STATUS_LABELS[status] ?? status;
}

export function closeoutArtifactStateLabel(state: string): string {
  return CLOSEOUT_ARTIFACT_STATE_LABELS[state] ?? state;
}
