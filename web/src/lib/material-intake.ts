/**
 * Athena material-intake (Q2 live extraction) web contract.
 *
 * Mirrors app/modules/athena-material-intake/types.ts DraftMaterialList.
 * Honesty rules the UI must preserve:
 * - Fixture provenance is SAMPLE data, never the user's photo/note, and
 *   is labelled as such with the fallback reason.
 * - Drafts always require review and are never customer-facing; there
 *   is no estimate write in this slice.
 * - Only stored photos (storagePath present, JPEG) are offered; legacy
 *   fileUrl-only photos are never rendered or sent (#870).
 */

export interface MaterialIntakePhotoOption {
  id: string;
  fileName: string;
  storagePath: string;
}

export interface MaterialIntakeDraftLine {
  description: string;
  quantity: number;
  unit: string;
  wastePct: number;
  quantityWithWaste: number;
  confidence: number;
  evidence?: string;
  priceState: "current" | "stale" | "unmatched";
  unitPrice: number | null;
  priceUnit: string | null;
  lineTotal: number | null;
  costbookTrace: {
    supplier: string;
    productKey: string;
    productName: string;
    observedAt: string;
    ageDays: number;
    matchScore: number;
  } | null;
  labels: string[];
}

export interface MaterialIntakeDraft {
  source: "jobsite_photo" | "handwritten_note";
  requiresReview: true;
  customerFacing: false;
  provenance: "gemini" | "fixture";
  fallbackReason?: string;
  warnings: string[];
  lines: MaterialIntakeDraftLine[];
  unquantifiedNotes: string[];
  pricedSubtotal: number;
  unpricedLineCount: number;
  staleLineCount: number;
}

export interface MaterialIntakeCapabilities {
  photoIntakeEnabled: boolean;
  liveExtractionEnabled: boolean;
}

/**
 * Photos eligible for intake: stored (storagePath), photo type, JPEG.
 * The caller maps ProjectFile rows to this shape WITHOUT fileUrl, so a
 * legacy URL can never reach the panel.
 */
export function eligibleIntakePhotos(
  files: readonly { id: string; fileType: string; fileName: string; storagePath: string | null }[],
): MaterialIntakePhotoOption[] {
  return files
    .filter(
      (file): file is typeof file & { storagePath: string } =>
        file.fileType === "photo" &&
        typeof file.storagePath === "string" &&
        file.storagePath.length > 0 &&
        /\.jpe?g$/i.test(file.storagePath),
    )
    .map((file) => ({ id: file.id, fileName: file.fileName, storagePath: file.storagePath }));
}

/**
 * Selection reconciled against the current photo list: a stale/empty
 * selection (e.g. first photo uploaded after mount) falls back to the
 * first available photo instead of leaving submit disabled.
 */
export function resolveIntakePhotoSelection(
  photos: readonly MaterialIntakePhotoOption[],
  selectedId: string,
): string {
  return photos.some((photo) => photo.id === selectedId) ? selectedId : (photos[0]?.id ?? "");
}

const FALLBACK_LABELS: Record<string, string> = {
  "flag-off": "Live extraction is off in this environment.",
  "provider-not-google": "The model provider is not configured for live extraction.",
  "credentials-missing": "The model provider credentials are missing.",
  "spend-cap-reached": "Athena's spend cap is reached.",
  "spend-check-failed": "The spend-cap check failed, so live extraction did not run.",
  "organization-drafts-paused": "Your organization has paused Athena model drafts.",
  "organization-policy-unavailable":
    "Your organization's Athena policy could not be read, so live extraction did not run.",
  "provider-error": "Live extraction failed.",
};

/** Banner copy for a draft; null only for a live extraction. */
export function draftProvenanceBanner(draft: MaterialIntakeDraft): string | null {
  if (draft.provenance === "gemini") return null;
  const reason = draft.fallbackReason
    ? (FALLBACK_LABELS[draft.fallbackReason] ?? "Live extraction did not run.")
    : "Live extraction did not run.";
  return `Sample data — not from your photo or note. ${reason} This draft shows the review format only.`;
}

export function formatMoney(value: number | null): string {
  if (value === null) return "Unpriced";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
