/**
 * Document estimator hybrid (D10, Billy Dec 30, 2026).
 *
 * One estimator identity — name + mobile + email, labelled "Estimator" —
 * shared by every Copperline document family (proposal, contract,
 * invoice, field, money, and the remaining selections/schedule/change
 * order renderers). Resolution precedence, highest first:
 *
 *   1. frozen — the estimator frozen into the document's issue/send
 *      snapshot. A frozen `null` means "issued with no estimator" and
 *      suppresses everything below it; a later Settings change must
 *      never rewrite an issued document.
 *   2. override — a per-document override supplied by the caller.
 *      `null` explicitly suppresses the Settings default for this
 *      document; `undefined` inherits.
 *   3. settingsDefault — the organization Settings default
 *      (`estimatorName` / `estimatorMobile` / `estimatorEmail` in the
 *      organization-settings JSON; no migration).
 *
 * Nothing is invented: no name, no block. An estimator with a blank
 * name resolves to null at every layer. This module is pure
 * presentation plumbing — it sends nothing and persists nothing;
 * callers freeze the resolved value into their existing snapshot JSON
 * at issue time (proposal send snapshot, contract snapshot) via
 * `freezeDocumentEstimator`.
 */
import {
  COPPERLINE_INK,
  bounds,
  drawSectionHeading,
  ensureSpace,
  type CopperlineFonts,
} from "./pdf-copperline";

export interface DocumentEstimator {
  name: string;
  /** Mobile number (the prior decision: name + mobile + email). */
  mobile?: string | null;
  /** Legacy alias for `mobile` (remaining-documents renderer shape). */
  phone?: string | null;
  email?: string | null;
}

/** Normalized estimator: trimmed, mobile resolved, blanks dropped. */
export type ResolvedDocumentEstimator = {
  name: string;
  mobile: string | null;
  email: string | null;
  // Index signature so the frozen value drops into Prisma JSON
  // snapshot columns without a cast.
  [key: string]: string | null;
};

/**
 * Tri-state estimator input: an estimator wins, `null` suppresses,
 * `undefined` inherits from the next layer down.
 */
export type DocumentEstimatorInput = DocumentEstimator | null | undefined;

export interface DocumentEstimatorLayers {
  /** Frozen at issue/send. `undefined` = legacy snapshot, fall through. */
  frozen?: DocumentEstimatorInput;
  /** Per-document override. `null` suppresses the Settings default. */
  override?: DocumentEstimatorInput;
  /** Organization Settings default. */
  settingsDefault?: DocumentEstimatorInput;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed : null;
}

/** Normalize one layer; a blank/absent name is no estimator at all. */
export function normalizeDocumentEstimator(
  estimator: DocumentEstimatorInput,
): ResolvedDocumentEstimator | null {
  const name = clean(estimator?.name);
  if (!name) return null;
  return {
    name,
    mobile: clean(estimator?.mobile) ?? clean(estimator?.phone),
    email: clean(estimator?.email),
  };
}

/**
 * Resolve the hybrid: frozen > per-document override > Settings
 * default. A present-but-null frozen/override layer suppresses the
 * layers below it instead of falling through.
 */
export function resolveDocumentEstimator(
  layers: DocumentEstimatorLayers,
): ResolvedDocumentEstimator | null {
  if (layers.frozen !== undefined) return normalizeDocumentEstimator(layers.frozen);
  if (layers.override !== undefined) return normalizeDocumentEstimator(layers.override);
  return normalizeDocumentEstimator(layers.settingsDefault);
}

/**
 * The value to freeze into an issue/send snapshot: the resolved
 * estimator as a plain JSON-safe copy, or `null` for "issued with no
 * estimator" (which later renders must honor over live Settings).
 */
export function freezeDocumentEstimator(
  layers: Omit<DocumentEstimatorLayers, "frozen">,
): ResolvedDocumentEstimator | null {
  return resolveDocumentEstimator(layers);
}

/**
 * Persisted per-document override (D10 remainder, Dec 31, 2026).
 * Stored tri-state in one nullable JSON column so "inherit" and
 * "suppress" stay distinct without extra columns:
 *   null/absent        -> inherit the Settings default
 *   { suppressed: true } -> no Estimator block on this document
 *   { name, mobile, email } -> this document's estimator
 * Unknown shapes resolve to inherit (undefined), never a guess.
 */
export type StoredEstimatorOverride =
  | { suppressed: true }
  | { name: string; mobile?: string | null; email?: string | null }
  | null;

export function estimatorOverrideFromJson(value: unknown): DocumentEstimatorInput {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (record.suppressed === true) return null;
  const pick = (key: string): string | null =>
    typeof record[key] === "string" ? clean(record[key] as string) : null;
  const name = pick("name");
  if (!name) return undefined;
  return { name, mobile: pick("mobile") ?? pick("phone"), email: pick("email") };
}

/** API/DTO shape of a stored override; null = inherit. */
export function estimatorOverrideToDto(value: unknown): StoredEstimatorOverride {
  const parsed = estimatorOverrideFromJson(value);
  if (parsed === undefined) return null;
  if (parsed === null) return { suppressed: true };
  return normalizeDocumentEstimator(parsed);
}

/**
 * Validate + normalize a caller-supplied override for storage.
 * `undefined` = leave unchanged (update) / inherit (create);
 * `null` = clear back to inherit. A named override needs a name.
 */
export function estimatorOverrideForStorage(
  input: StoredEstimatorOverride | undefined,
): StoredEstimatorOverride | undefined {
  if (input === undefined || input === null) return input;
  if ("suppressed" in input && input.suppressed === true) return { suppressed: true };
  const normalized = normalizeDocumentEstimator(input as DocumentEstimator);
  if (!normalized) throw new Error("Estimator override requires a name");
  return normalized;
}

/** Lines to print under the "Estimator" heading, or null for no block. */
export function documentEstimatorLines(
  estimator: DocumentEstimatorInput,
): string[] | null {
  const resolved = normalizeDocumentEstimator(estimator);
  if (!resolved) return null;
  return [resolved.name, resolved.mobile, resolved.email].filter(
    (line): line is string => Boolean(line),
  );
}

/**
 * Settings default from the organization-settings JSON blob
 * (`estimatorName` / `estimatorMobile` / `estimatorEmail`;
 * `estimatorPhone` accepted as the legacy key). Unknown shapes and
 * non-string values resolve to no estimator, never a guess.
 */
export function documentEstimatorFromSettings(
  settingsJson: unknown,
): ResolvedDocumentEstimator | null {
  if (!settingsJson || typeof settingsJson !== "object" || Array.isArray(settingsJson)) {
    return null;
  }
  const record = settingsJson as Record<string, unknown>;
  const pick = (key: string): string | null =>
    typeof record[key] === "string" ? clean(record[key] as string) : null;
  return normalizeDocumentEstimator({
    name: pick("estimatorName") ?? "",
    mobile: pick("estimatorMobile") ?? pick("estimatorPhone"),
    email: pick("estimatorEmail"),
  });
}

/**
 * Estimator from a frozen snapshot JSON value (proposal send snapshot
 * / contract snapshot). Distinguishes the three states renderers need:
 * key absent (`undefined`, legacy — fall through to live layers),
 * frozen null (suppress), frozen estimator (print exactly that).
 */
export function documentEstimatorFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): DocumentEstimatorInput {
  if (!snapshot || !("estimator" in snapshot)) return undefined;
  const value = snapshot.estimator;
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const pick = (key: string): string | null =>
    typeof record[key] === "string" ? clean(record[key] as string) : null;
  const name = pick("name");
  if (!name) return null;
  return { name, mobile: pick("mobile") ?? pick("phone"), email: pick("email") };
}

/**
 * Draw the "Estimator" block (heading + name/mobile/email), kept
 * together on one page so the email never orphans alone. No-op when
 * the resolved estimator is null — no placeholder section.
 */
export function drawDocumentEstimator(
  doc: any,
  fonts: CopperlineFonts,
  estimator: DocumentEstimatorInput,
  accentColor?: string | null,
): void {
  const lines = documentEstimatorLines(estimator);
  if (!lines) return;
  const { left, right } = bounds(doc);
  const lineHeight = 15;
  // Heading + every line stay together (D5 orphan class).
  ensureSpace(doc, 34 + lines.length * lineHeight);
  drawSectionHeading(doc, fonts, "Estimator", lines.length * lineHeight, accentColor);
  for (const line of lines) {
    doc.font(fonts.body).fontSize(10).fillColor(COPPERLINE_INK)
      .text(line, left, doc.y, { width: right - left });
    doc.x = left;
    doc.moveDown(0.35);
  }
  doc.fillColor(COPPERLINE_INK);
  doc.x = left;
  doc.moveDown(0.4);
}
