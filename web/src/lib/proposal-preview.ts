// Pure helpers for the phone-friendly proposal preview
// (web/src/components/proposals/proposal-pdf-preview-viewer.tsx).
//
// The mobile view mirrors what the letter PDF prints — same sections, same
// price text, same date shape — so these helpers deliberately follow the
// PDFKit renderers in app/modules/proposal-generator/service.ts and the
// formatters in app/modules/documents/format.ts instead of the portal
// pages' display formatting:
// - currency: USD with at most 2 fraction digits ("$604.00", "$7,105.07");
// - date: UTC YYYY-MM-DD ("2026-12-01");
// - estimate-backed proposals print "Client Proposal" with the
//   "Proposal price / Proposal price range / Lump-sum project price"
//   secondary line; project drafts print "Client Proposal Draft" with the
//   "Final quoted price / Early planning range / Draft pending pricing
//   review" secondary line.
import type {
  Proposal,
  ProposalPaymentScheduleEntry,
} from "@/lib/api";

export function formatPreviewCurrency(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "Not set";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatPreviewDate(value: string | null | undefined): string {
  if (!value) return "Date unavailable";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Date unavailable";
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  const day = String(parsed.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function proposalPreviewTitle(
  proposal: Pick<Proposal, "estimateId">,
): string {
  return proposal.estimateId ? "Client Proposal" : "Client Proposal Draft";
}

export function proposalPreviewPrice(proposal: Pick<
  Proposal,
  "estimateId" | "priceLow" | "priceHigh" | "finalPrice"
>): { primary: string; secondary: string } {
  const finalPrice = toNullableNumber(proposal.finalPrice);
  const priceLow = toNullableNumber(proposal.priceLow);
  const priceHigh = toNullableNumber(proposal.priceHigh);
  if (finalPrice !== null) {
    return {
      primary: formatPreviewCurrency(finalPrice),
      secondary: proposal.estimateId
        ? "Proposal price"
        : "Final quoted price",
    };
  }
  if (priceLow !== null || priceHigh !== null) {
    if (proposal.estimateId) {
      if (priceLow !== null && priceHigh !== null) {
        return {
          primary:
            priceLow === priceHigh
              ? formatPreviewCurrency(priceLow)
              : `${formatPreviewCurrency(Math.min(priceLow, priceHigh))}–${formatPreviewCurrency(Math.max(priceLow, priceHigh))}`,
          secondary: "Proposal price range",
        };
      }
      return {
        primary: formatPreviewCurrency(priceLow ?? priceHigh),
        secondary: "Proposal price range",
      };
    }
    return {
      primary: `${formatPreviewCurrency(priceLow)} - ${formatPreviewCurrency(priceHigh)}`,
      secondary: "Early planning range",
    };
  }
  return {
    primary: "Pricing in progress",
    secondary: proposal.estimateId
      ? "Lump-sum project price"
      : "Draft pending pricing review",
  };
}

export function parseProposalPaymentSchedule(
  value: unknown,
): ProposalPaymentScheduleEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ProposalPaymentScheduleEntry[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as {
      label?: unknown;
      amountPercent?: unknown;
      notes?: unknown;
    };
    if (typeof entry.label !== "string" || entry.label.trim() === "") continue;
    const amountPercent =
      typeof entry.amountPercent === "number" &&
      Number.isFinite(entry.amountPercent)
        ? entry.amountPercent
        : null;
    if (amountPercent === null) continue;
    entries.push({
      label: entry.label,
      amountPercent,
      ...(typeof entry.notes === "string" && entry.notes !== ""
        ? { notes: entry.notes }
        : {}),
    });
  }
  return entries;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}
