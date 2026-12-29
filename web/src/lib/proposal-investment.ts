import type { ProposalSendSnapshot } from "@/lib/api";

// Send-path design §2/§5: the customer portal proposal view renders the
// frozen verified snapshot from the last gated transition — the same
// record the proposal PDF renders — instead of the live proposal
// amounts. A snapshot freezes the proposal-level amounts (finalPrice /
// priceLow / priceHigh) with their D2 labels (totalLabel, rangeLabels)
// at send time; an edit after send is invisible to the customer until a
// re-gated resend freezes a new snapshot. Drafts and proposals sent
// before the gate landed have no snapshot and fall back to the live
// amounts, without labels.
//
// Per-line labels have no portal amount to attach to: the portal shows
// the Investment and the allowances, not the estimate lines. A line
// claim still reaches the customer through the derived total label (§6
// — the total carries the weakest input's label), and the allowances
// carry their own labels via ProposalSelectionsAllowancesReadonly.
export interface ProposalInvestmentSource {
  finalPrice: number | null;
  priceLow: number | null;
  priceHigh: number | null;
  sendSnapshot?: ProposalSendSnapshot | null;
}

export type ProposalInvestmentDisplay =
  | { kind: "final"; amount: number; amountLabel: string | null; totalLabel: string | null }
  | { kind: "range"; low: number; high: number; lowLabel: string | null; highLabel: string | null; totalLabel: string | null }
  | { kind: "none"; totalLabel: string | null };

export function resolveProposalInvestment(source: ProposalInvestmentSource): ProposalInvestmentDisplay {
  const snapshot = source.sendSnapshot ?? null;
  // When a snapshot exists the frozen record wins wholesale — falling
  // back to a live amount for a null snapshot field would leak an edit
  // made after send (e.g. a finalPrice added after a range send).
  const finalPrice = snapshot ? snapshot.finalPrice : source.finalPrice;
  const priceLow = snapshot ? snapshot.priceLow : source.priceLow;
  const priceHigh = snapshot ? snapshot.priceHigh : source.priceHigh;
  const totalLabel = snapshot?.totalLabel ?? null;
  if (finalPrice != null) {
    return { kind: "final", amount: finalPrice, amountLabel: null, totalLabel };
  }
  if (priceLow != null && priceHigh != null) {
    return {
      kind: "range",
      low: priceLow,
      high: priceHigh,
      lowLabel: snapshot?.rangeLabels.low ?? null,
      highLabel: snapshot?.rangeLabels.high ?? null,
      totalLabel,
    };
  }
  if (priceLow != null || priceHigh != null) {
    // A lone endpoint renders as a single amount (mirroring the PDF's
    // formatPriceRange fallback) with that endpoint's own range label.
    const isLow = priceLow != null;
    return {
      kind: "final",
      amount: (priceLow ?? priceHigh) as number,
      amountLabel: isLow ? snapshot?.rangeLabels.low ?? null : snapshot?.rangeLabels.high ?? null,
      totalLabel,
    };
  }
  return { kind: "none", totalLabel };
}

// The D2 labels for one Investment display, in display order. Each
// range-endpoint label names its endpoint in the caption ("Low: …" /
// "High: …"), so a warning on only one endpoint cannot be mistaken for
// the other: the two endpoints share one amount line, and a bare label
// would render identically whether it belonged to the low or the high
// end. Identical endpoint labels render once as "Low and high: …". The
// derived total label stays a separate caption, never folded into an
// endpoint warning. A lone endpoint rendered as a single amount needs
// no endpoint name — its label can only belong to the amount shown.
export function proposalInvestmentLabels(display: ProposalInvestmentDisplay): string[] {
  const labels: string[] = [];
  if (display.kind === "range") {
    if (display.lowLabel && display.lowLabel === display.highLabel) {
      labels.push(`Low and high: ${display.lowLabel}`);
    } else {
      if (display.lowLabel) labels.push(`Low: ${display.lowLabel}`);
      if (display.highLabel) labels.push(`High: ${display.highLabel}`);
    }
  } else if (display.kind === "final" && display.amountLabel) {
    labels.push(display.amountLabel);
  }
  if (display.totalLabel) labels.push(display.totalLabel);
  return [...new Set(labels)];
}

export type ProposalSnapshotTextField =
  | "companyName"
  | "scopeOfWork"
  | "assumptions"
  | "exclusions"
  | "timeline"
  | "termsAndConditions";

/**
 * Customer-visible proposal text: the frozen send-snapshot value when
 * the snapshot carries the field (including a frozen null — a post-send
 * staff edit stays invisible until a re-gated resend), otherwise the
 * live value (draft, or a legacy snapshot frozen before text capture).
 * Mirrors the backend `frozenSnapshotText` rule so portal, PDF, and
 * staff views tell the customer one story.
 */
export function resolveProposalSnapshotText(
  source: { sendSnapshot?: ProposalSendSnapshot | null },
  field: ProposalSnapshotTextField,
  live: string | null | undefined,
): string | null {
  const snapshot = source.sendSnapshot ?? null;
  if (snapshot && field in snapshot) return snapshot[field] ?? null;
  return live ?? null;
}
