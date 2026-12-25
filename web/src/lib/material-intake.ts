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
 * Extraction size budget, mirrored from the server
 * (ATHENA_PHOTO_MAX_BASE64_CHARS in app/modules/athena-transport):
 * stored JPEGs whose base64 exceeds the cap are refused before any
 * model call. ProjectFile carries no size column, so the picker cannot
 * label individual photos; it states the limit up front instead.
 * There is no downscale: re-encoding client-side would break the
 * stored-photo-only rule (#870), and no server image codec is bundled.
 */
export const MAX_INTAKE_PHOTO_BASE64_CHARS = 700_000;
export const MAX_INTAKE_PHOTO_BYTES = 525_000; // largest n with 4*ceil(n/3) <= cap
export const INTAKE_PHOTO_SIZE_HINT =
  "Athena reads stored JPEGs up to about 0.5 MB. A larger photo will be refused — attach a smaller copy, or use Note text.";

/**
 * Identity of one intake submission. Draft and error state are bound
 * to this identity, never to "whatever is selected now": the saved
 * photo list can change under the panel (parent refresh deleting or
 * reordering photos), silently moving the effective selection to a
 * different photo, and an in-flight response can land after such a
 * change. Binding results to the submitted project+input makes a
 * wrong-photo draft unrenderable instead of relying on every change
 * path remembering to clear state (#1599 follow-up).
 */
export type MaterialIntakeInputIdentity =
  | { source: "jobsite_photo"; projectId: string; fileId: string }
  | { source: "handwritten_note"; projectId: string; noteText: string };

export function materialIntakeInputKey(input: MaterialIntakeInputIdentity): string {
  return input.source === "jobsite_photo"
    ? JSON.stringify(["jobsite_photo", input.projectId, input.fileId])
    : JSON.stringify(["handwritten_note", input.projectId, input.noteText.trim()]);
}

export interface MaterialIntakeBoundResult<T> {
  inputKey: string;
  value: T;
}

export function bindIntakeResult<T>(
  inputKey: string,
  value: T,
): MaterialIntakeBoundResult<T> {
  return { inputKey, value };
}

/** The bound value only while the panel still shows that exact input. */
export function visibleIntakeResult<T>(
  result: MaterialIntakeBoundResult<T> | null,
  currentInputKey: string,
): T | null {
  return result !== null && result.inputKey === currentInputKey ? result.value : null;
}

/**
 * An in-flight response may only land if the panel's current input is
 * still the submitted one; otherwise it is discarded, not displayed
 * under the replacement photo/note.
 */
export function shouldAcceptIntakeResponse(
  submittedInputKey: string,
  currentInputKey: string,
): boolean {
  return submittedInputKey === currentInputKey;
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
