import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface StatusBadgeProps {
  status: string;
  className?: string;
}

// Tones map onto the shared semantic tokens (globals.css) rather than raw
// Tailwind palette shades, so a status badge always matches the same
// success/warning/info/destructive language used everywhere else in the
// app - and so the light/dark swap is free (each token flips under .dark).
// "Processing"/category states with no severity (field_execution, viewed,
// policy_check, ...) use the brand copper family per the design system's
// --status-processing: copper convention, rather than inventing a new
// color the design system doesn't define. Neutral/closed states use muted.
//
// Uses --accent/--accent-foreground rather than --primary/--primary-foreground:
// copper itself (--primary, #b87333) is only 3.73:1 as text on the light
// card and 4.23:1 on the dark accent - fails WCAG AA's 4.5:1 (confirmed by
// computing the real contrast ratio, the same audit that caught
// --copper-foreground's failure on solid copper buttons).
// --accent-foreground passes as text on the accent surface it actually
// sits on: 4.80:1 light (#94542f on #eee7df), 12.15:1 dark (#f2ddc2 on the
// 16%-copper accent) - recomputed when dark --copper was unified to
// #b87333. (The previous comment's 6.12:1 / 13.10:1 were text-on-card
// figures, not the operative on-accent pair.)
// Solid semantic fills use their paired foreground token so badge text stays
// contrast-safe in both themes. The prior translucent fill/text combination
// was readable on the page surface but did not guarantee 4.5:1 on the badge.
const TONE_SUCCESS = "border-success/40 bg-success text-success-foreground";
const TONE_WARNING = "border-warning/40 bg-warning text-warning-foreground";
const TONE_INFO = "border-info/40 bg-info text-info-foreground";
const TONE_DESTRUCTIVE = "border-destructive/40 bg-destructive text-destructive-foreground";
const TONE_DESTRUCTIVE_STRONG = "border-destructive/60 bg-destructive text-destructive-foreground";
const TONE_PROCESSING = "border-accent-foreground/20 bg-accent text-accent-foreground";
const TONE_NEUTRAL = "border-border bg-muted text-muted-foreground";

const STATUS_TONES: Record<string, string> = {
  accepted: TONE_SUCCESS,
  active: TONE_SUCCESS,
  active_job: TONE_SUCCESS,
  archived: TONE_NEUTRAL,
  blocked: TONE_DESTRUCTIVE,
  change_orders: TONE_WARNING,
  closeout: TONE_INFO,
  complete: TONE_SUCCESS,
  completed: TONE_SUCCESS,
  contract: TONE_WARNING,
  dispatched: TONE_INFO,
  draft: TONE_WARNING,
  estimating: TONE_INFO,
  estimate: TONE_INFO,
  field_execution: TONE_PROCESSING,
  generated: TONE_INFO,
  high: TONE_DESTRUCTIVE,
  in_progress: TONE_INFO,
  low: TONE_NEUTRAL,
  medium: TONE_WARNING,
  needs_attention: TONE_WARNING,
  on_site: TONE_SUCCESS,
  opportunity: TONE_INFO,
  lost: TONE_DESTRUCTIVE,
  overdue: TONE_DESTRUCTIVE,
  paid: TONE_SUCCESS,
  paused: TONE_WARNING,
  pending_signature: TONE_WARNING,
  partially_paid: TONE_WARNING,
  proposal: TONE_INFO,
  proposed: TONE_INFO,
  proposal_draft: TONE_WARNING,
  proposal_sent: TONE_INFO,
  rejected: TONE_DESTRUCTIVE,
  changes_requested: TONE_WARNING,
  declined: TONE_DESTRUCTIVE,
  expired: TONE_NEUTRAL,
  scheduled: TONE_INFO,
  captured: TONE_SUCCESS,
  sent: TONE_INFO,
  signed: TONE_SUCCESS,
  site_visit: TONE_PROCESSING,
  todo: TONE_NEUTRAL,
  traveling: TONE_INFO,
  unassigned: TONE_NEUTRAL,
  unscheduled: TONE_NEUTRAL,
  urgent: TONE_DESTRUCTIVE_STRONG,
  viewed: TONE_PROCESSING,
  void: TONE_NEUTRAL,
  voided: TONE_NEUTRAL,
  cancelled: TONE_NEUTRAL,
  won: TONE_SUCCESS,
  warranty: TONE_WARNING,

  // DES-10-F8: Copperline proposal selection decisions (section 03).
  // ACTION REQUIRED is an open decision needing attention; CONFIRMED is a
  // settled decision.
  action_required: TONE_WARNING,
  confirmed: TONE_SUCCESS,

  // Athena kernel execution states (AthenaKernelState) and telemetry span
  // statuses (AthenaTelemetryStatus) - A10 observability. None of these
  // strings collide with an existing key above, so they share the same
  // STATUS_TONES palette rather than a second, parallel tone table.
  ok: TONE_SUCCESS,
  succeeded: TONE_SUCCESS,
  error: TONE_DESTRUCTIVE,
  failed: TONE_DESTRUCTIVE,
  denied: TONE_DESTRUCTIVE,
  degraded: TONE_WARNING,
  executing: TONE_INFO,
  routing: TONE_INFO,
  planning: TONE_INFO,
  context_building: TONE_NEUTRAL,
  created: TONE_NEUTRAL,
  policy_check: TONE_PROCESSING,
  awaiting_approval: TONE_WARNING,
  needs_clarification: TONE_WARNING,
  partially_succeeded: TONE_WARNING,
};

const STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelled",
  changes_requested: "Changes Requested",
  declined: "Declined",
  dispatched: "Dispatched",
  expired: "Expired",
  on_site: "On Site",
  partially_paid: "Partially Paid",
  pending_signature: "Awaiting Signature",
  proposal_draft: "Proposal Draft",
  proposal_sent: "Proposal Sent",
  unscheduled: "Unscheduled",
  ok: "OK",
  context_building: "Building Context",
  policy_check: "Policy Check",
  awaiting_approval: "Awaiting Approval",
  needs_clarification: "Needs Clarification",
  partially_succeeded: "Partially Succeeded",
};

export function formatStatusLabel(status: string): string {
  const normalizedStatus = status.toLowerCase().replaceAll(" ", "_");
  const labeled = STATUS_LABELS[normalizedStatus];
  if (labeled) return labeled;
  return status.replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const normalizedStatus = status.toLowerCase().replaceAll(" ", "_");

  return (
    <Badge
      variant="outline"
      className={cn("border-border/70", STATUS_TONES[normalizedStatus] ?? "bg-muted/60 text-foreground", className)}
    >
      {formatStatusLabel(status)}
    </Badge>
  );
}
