import type { Prisma } from "../../generated/prisma/client";
import { logWarn } from "../../backend/logging";

/**
 * Write-side companion to the PDF logo loader
 * (`app/modules/documents/pdf-logo-storage.ts`).
 *
 * The loader reads exactly one slot — `SettingsAssetUpload(orgId,
 * "logoUrl")` — and pins bucket, path, content type, and size before any
 * byte is fetched. This module keeps that slot in sync with the logo Brand
 * Studio currently shows, so a PDF can never render a logo the org no
 * longer displays, and a logo that lives in the org's own storage can be
 * rendered once its reference is recorded.
 *
 * Rules (issue #870, founder decision 2026-12-10):
 * - A logo uploaded through the SettingsAssetUpload flow already writes
 *   the row; when the profile points at the app-owned proxy URL
 *   (`/api/brand-assets/<orgId>/logoUrl`) the row is left untouched.
 * - A logo set by URL that identifies an object in the org's own
 *   `project-files` storage (`organizations/<orgId>/brand-assets/
 *   logoUrl-<uuid>`) derives the reference — but only after the object is
 *   verified through the Supabase Storage metadata API (PNG/JPEG, within
 *   size bounds). An unverifiable object clears the slot instead.
 * - Any other logo (external URL, TradeOS master-logo default, empty)
 *   clears the slot: external-URL logos do not render in PDFs until they
 *   are re-uploaded, and PDFs fall back to the company name.
 * - No user-supplied URL is ever fetched at PDF render time. The only
 *   network call here is a Storage *metadata* lookup at write time, and
 *   the loader still re-validates everything (bucket, path, content type,
 *   size, bytes) before rendering.
 */

const PDF_LOGO_ASSET_KEY = "logoUrl";
const PDF_LOGO_BUCKET = "project-files";
const PDF_LOGO_MIN_BYTES = 24;
const PDF_LOGO_MAX_BYTES = 1024 * 1024;
const PDF_LOGO_CONTENT_TYPES = ["image/png", "image/jpeg"] as const;
const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export type PdfLogoReferenceClassification =
  | { kind: "proxy" }
  | { kind: "storage"; storagePath: string }
  | { kind: "other" };

export type PdfLogoReferencePlan =
  | { action: "keep" }
  | {
      action: "upsert";
      storageBucket: string;
      storagePath: string;
      contentType: string;
      sizeBytes: number;
    }
  | { action: "clear" };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Pure classification of a Brand Studio logo URL against the org's own
 * storage identity. No network access. `supabaseOrigin` is the configured
 * Supabase project origin (from SUPABASE_URL); when it is null no URL can
 * be proven to be the org's own storage, so every URL classifies "other".
 */
export function classifyPdfLogoUrl(
  orgId: string,
  logoUrl: string | null | undefined,
  supabaseOrigin: URL | null,
): PdfLogoReferenceClassification {
  const trimmed = typeof logoUrl === "string" ? logoUrl.trim() : "";
  if (!trimmed || !orgId) return { kind: "other" };
  // The org-owned proxy URL, with an optional query string (e.g. a
  // cache-buster the console appends). The proxy ignores the query, so
  // only the pathname identifies the slot. Only the relative form the app
  // itself writes matches — an absolute URL on any host with this path is
  // not the app's proxy and must not keep a slot alive.
  const proxyPath = `/api/brand-assets/${orgId}/logoUrl`;
  if (trimmed.startsWith("/")) {
    try {
      if (new URL(trimmed, "http://localhost").pathname === proxyPath) return { kind: "proxy" };
    } catch {
      // Not a parseable path — falls through to "other" below.
    }
  }
  if (!supabaseOrigin) return { kind: "other" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: "other" };
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.hostname !== supabaseOrigin.hostname
  ) {
    return { kind: "other" };
  }
  const storagePattern = new RegExp(
    `^/storage/v1/object/(?:public|authenticated)/project-files/organizations/${escapeRegExp(orgId)}/brand-assets/logoUrl-(${UUID_PATTERN})$`,
    "i",
  );
  const match = storagePattern.exec(parsed.pathname);
  if (!match) return { kind: "other" };
  return { kind: "storage", storagePath: `organizations/${orgId}/brand-assets/logoUrl-${match[1]}` };
}

function supabaseOrigin(): URL | null {
  const base = process.env.SUPABASE_URL?.trim();
  if (!base) return null;
  try {
    const origin = new URL(base);
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.search ||
        origin.hash || origin.pathname !== "/" || !origin.hostname.endsWith(".supabase.co")) return null;
    return origin;
  } catch {
    return null;
  }
}

function supabaseServiceSecret(): string | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return secret || null;
}

export interface VerifiedPdfLogoObject {
  contentType: string;
  sizeBytes: number;
}

/**
 * Verifies an owned storage object through the Supabase Storage list API
 * (metadata only — no object bytes are downloaded). Returns null when the
 * object cannot be verified, is not a PDF-renderable image, or is outside
 * the loader's size bounds. Fail-closed on every error path.
 */
export async function verifyOwnedPdfLogoObject(
  storagePath: string,
): Promise<VerifiedPdfLogoObject | null> {
  const origin = supabaseOrigin();
  const secret = supabaseServiceSecret();
  if (!origin || !secret) return null;

  const prefix = "organizations/";
  if (!storagePath.startsWith(prefix)) return null;
  const slash = storagePath.lastIndexOf("/");
  if (slash <= prefix.length) return null;
  const directory = storagePath.slice(0, slash + 1);
  const objectName = storagePath.slice(slash + 1);
  if (!objectName) return null;

  try {
    const resource = new URL(`/storage/v1/object/list/${PDF_LOGO_BUCKET}`, origin);
    const response = await fetch(resource, {
      method: "POST",
      headers: {
        apikey: secret,
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefix: directory, search: objectName, limit: 5 }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      logWarn("pdf_logo.reference_verify_failed", { status: response.status });
      return null;
    }
    const items: unknown = await response.json();
    if (!Array.isArray(items)) return null;
    const match = items.find((item) => {
      if (!item || typeof item !== "object") return false;
      const name = (item as Record<string, unknown>).name;
      if (typeof name !== "string") return false;
      return name === storagePath || name === objectName || name.endsWith(`/${objectName}`);
    }) as Record<string, unknown> | undefined;
    if (!match) return null;
    const metadata = match.metadata as Record<string, unknown> | undefined;
    const size = metadata ? (metadata.size ?? metadata.contentLength) : undefined;
    const mime = metadata ? (metadata.mimetype ?? metadata.contentType) : undefined;
    if (typeof size !== "number" || !Number.isFinite(size)) return null;
    if (typeof mime !== "string") return null;
    const contentType = mime.split(";")[0].trim().toLowerCase();
    if (!(PDF_LOGO_CONTENT_TYPES as readonly string[]).includes(contentType)) return null;
    if (size < PDF_LOGO_MIN_BYTES || size > PDF_LOGO_MAX_BYTES) return null;
    return { contentType, sizeBytes: size };
  } catch (error) {
    // Audit finding 11: log the cause (name only — no secret/path/tenant
    // details); unverifiable still clears the slot, shape unchanged.
    logWarn("pdf_logo.reference_verify_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return null;
  }
}

/**
 * Builds the slot plan for a logo URL Brand Studio is about to persist.
 * The proxy case keeps the row the upload flow wrote. A verified owned
 * storage object derives the reference. Everything else — external URL,
 * platform default, empty, unverifiable object — clears the slot so the
 * PDF falls back to the company name.
 */
export async function planPdfLogoReference(
  orgId: string,
  logoUrl: string | null | undefined,
): Promise<PdfLogoReferencePlan> {
  const classification = classifyPdfLogoUrl(orgId, logoUrl, supabaseOrigin());
  if (classification.kind === "proxy") return { action: "keep" };
  if (classification.kind === "storage") {
    const verified = await verifyOwnedPdfLogoObject(classification.storagePath);
    if (!verified) return { action: "clear" };
    return {
      action: "upsert",
      storageBucket: PDF_LOGO_BUCKET,
      storagePath: classification.storagePath,
      contentType: verified.contentType,
      sizeBytes: verified.sizeBytes,
    };
  }
  return { action: "clear" };
}

/**
 * Applies a plan inside the same database transaction that persists the
 * profile/settings logo URL, so the row and the displayed logo can never
 * drift apart. "keep" is a no-op; "clear" removes the row (no-op when
 * absent); "upsert" points the slot at the verified object.
 */
export async function applyPdfLogoReferencePlan(
  tx: Prisma.TransactionClient,
  orgId: string,
  plan: PdfLogoReferencePlan,
): Promise<void> {
  if (plan.action === "keep") return;
  if (plan.action === "clear") {
    await tx.settingsAssetUpload.deleteMany({
      where: { orgId, assetKey: PDF_LOGO_ASSET_KEY },
    });
    return;
  }
  await tx.settingsAssetUpload.upsert({
    where: { orgId_assetKey: { orgId, assetKey: PDF_LOGO_ASSET_KEY } },
    update: {
      storageBucket: plan.storageBucket,
      storagePath: plan.storagePath,
      contentType: plan.contentType,
      sizeBytes: plan.sizeBytes,
    },
    create: {
      orgId,
      assetKey: PDF_LOGO_ASSET_KEY,
      storageBucket: plan.storageBucket,
      storagePath: plan.storagePath,
      contentType: plan.contentType,
      sizeBytes: plan.sizeBytes,
      uploadedBy: null,
    },
  });
}
