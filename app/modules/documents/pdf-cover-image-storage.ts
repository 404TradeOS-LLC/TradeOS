import { prisma } from "../../db/client";
import { validatePdfLogoBytes } from "./pdf-logo";
import { isCopperlineCoverImageRef, type CopperlineCoverImageRef } from "./pdf-copperline";
import { logWarn } from "../../backend/logging";

/**
 * Cover-picture byte resolution (Billy Dec 26: cover picture = project
 * blueprint/photo). #870 rule applied to the cover: the client sends only
 * {projectId, fileId}; the storage path is read server-side from the
 * org-scoped ProjectFile row and the object is downloaded by reference
 * from the pinned private bucket. A user-supplied URL is never fetched —
 * `fileUrl` is not even selected, and a legacy row whose only locator is
 * `fileUrl` (storagePath null) resolves to null (house-sketch fallback),
 * never rendered.
 *
 * PNG/JPEG only: SVG is rejected for PDF v1 (extension, content-type and
 * byte validation all refuse it). Any refusal returns null so the cover
 * falls back to the sketch panel; storage internals never leak.
 */
const MAX_COVER_BYTES = 1024 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERATED_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

/** Generated project-file path shape: `<projectId>/<uuid>-<name>`. */
export function isGeneratedCoverImagePath(projectId: string, storagePath: string): boolean {
  if (!UUID_PATTERN.test(projectId)) return false;
  const prefix = `${projectId}/`;
  if (!storagePath.startsWith(prefix)) return false;
  return GENERATED_OBJECT_PATTERN.test(storagePath.slice(prefix.length));
}

/** Cover pictures are PNG/JPEG only; SVG (and everything else) refused. */
export function isCoverImagePathExtension(storagePath: string): boolean {
  return /\.(png|jpe?g)$/i.test(storagePath);
}

export interface CoverImageFileRecord {
  id: string;
  projectId: string;
  fileType: string;
  fileName: string;
  storagePath: string | null;
}

export type CoverImageFinder = (input: {
  orgId: string;
  projectId: string;
  fileId: string;
}) => Promise<CoverImageFileRecord | null>;

/** Reads a stored object by bucket+path reference; null when absent. */
export type CoverObjectReader = (ref: {
  bucket: string;
  path: string;
}) => Promise<{ bytes: Buffer; contentType: string | null } | null>;

export interface ResolveCoverImageDeps {
  findFile?: CoverImageFinder;
  readObject?: CoverObjectReader;
}

const findCoverImageFile: CoverImageFinder = async ({ orgId, projectId, fileId }) => {
  const row = await prisma.projectFile.findFirst({
    where: { id: fileId, projectId, project: { orgId } },
    select: { id: true, projectId: true, fileType: true, fileName: true, storagePath: true },
  });
  return row ?? null;
};

/**
 * Resolve {projectId, fileId} to validated cover bytes, or null.
 * `expectedProjectId`, when supplied, pins the picture to the document's
 * own project — a ref to another project in the same org still refuses.
 */
export async function loadCoverImageBytes(
  orgId: string | undefined,
  ref: CopperlineCoverImageRef | null | undefined,
  expectedProjectId?: string | null,
  deps: ResolveCoverImageDeps = {},
): Promise<Buffer | null> {
  if (!orgId || !UUID_PATTERN.test(orgId)) return null;
  if (!isCopperlineCoverImageRef(ref)) return null;
  if (!UUID_PATTERN.test(ref.projectId) || !UUID_PATTERN.test(ref.fileId)) return null;
  if (expectedProjectId && expectedProjectId !== ref.projectId) return null;
  try {
    const file = await (deps.findFile ?? findCoverImageFile)({
      orgId,
      projectId: ref.projectId,
      fileId: ref.fileId,
    });
    if (!file || file.projectId !== ref.projectId) return null;
    // Legacy URL-only row: never fetch fileUrl; re-upload into stored form.
    if (!file.storagePath) return null;
    if (!isGeneratedCoverImagePath(ref.projectId, file.storagePath)) return null;
    if (!isCoverImagePathExtension(file.storagePath)) return null;
    const object = await (deps.readObject ?? readCoverObject)({
      bucket: "project-files",
      path: file.storagePath,
    });
    if (!object || object.bytes.length > MAX_COVER_BYTES) return null;
    if (object.contentType && !["image/png", "image/jpeg"].includes(object.contentType)) {
      return null;
    }
    // Byte-level proof (PNG/JPEG magic + dimensions); SVG never passes.
    return validatePdfLogoBytes(object.bytes);
  } catch (error) {
    logWarn("pdf_cover_image.load_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return null;
  }
}

/**
 * Supabase Storage reader over the authenticated object endpoint, same
 * posture as pdf-logo-storage.ts: pinned https Supabase origin,
 * service-role key in headers only, no redirects, streamed size cap.
 * The path only ever comes from the DB row above.
 */
const readCoverObject: CoverObjectReader = async ({ bucket, path }) => {
  if (bucket !== "project-files") return null;
  const base = process.env.SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base || !secret) return null;
  let origin: URL;
  try {
    origin = new URL(base);
    if (
      origin.protocol !== "https:" || origin.username || origin.password ||
      origin.search || origin.hash || origin.pathname !== "/" ||
      !origin.hostname.endsWith(".supabase.co")
    ) return null;
  } catch { return null; }
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const resource = new URL(
    `/storage/v1/object/authenticated/project-files/${encodedPath}`, origin);
  const response = await fetch(resource, {
    headers: { Authorization: `Bearer ${secret}`, apikey: secret },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok || !response.body) {
    logWarn("pdf_cover_image.storage_fetch_failed", { status: response.status });
    return null;
  }
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? null;
  if (contentType && !["image/png", "image/jpeg"].includes(contentType)) return null;
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_COVER_BYTES)) return null;
  const reader = response.body.getReader();
  const parts: Buffer[] = [];
  let count = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      count += result.value.byteLength;
      if (count > MAX_COVER_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      parts.push(Buffer.from(result.value));
    }
  } finally { reader.releaseLock(); }
  return { bytes: Buffer.concat(parts), contentType };
};
