import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import {
  ATHENA_PHOTO_BUCKET,
  ATHENA_PHOTO_MAX_BASE64_CHARS,
  ATHENA_PHOTO_MAX_STORED_BYTES,
  type ProjectPhotoAttachmentRef,
} from "../athena-transport/types";
import { MaterialIntakeExtractionError } from "./extraction";
import type { MaterialIntakeInput, MaterialIntakeSource } from "./types";

/**
 * Stored project-photo resolution for material intake (route slice).
 *
 * #870 rule, applied to photos: the client sends only project/file ids.
 * The storage path is read from the org-scoped ProjectFile row server-side
 * and the object is downloaded by reference from the pinned private
 * bucket — a user-supplied URL is never fetched, and a legacy row whose
 * only locator is `fileUrl` (storagePath null) is refused, never rendered
 * or read. `fileUrl` is not even selected.
 *
 * Why not athena-transport's resolveStoredPhotoForIntake: that contract
 * validates an org-prefixed path (`<orgId>/...`), but real project
 * uploads are project-prefixed (`<projectId>/<uuid>-<name>`, see
 * web/src/lib/projectFileStorage.ts) and ProjectFile carries no
 * contentType/sizeBytes columns to validate against. This resolver is
 * the project-scoped equivalent: tenant isolation comes from the
 * org-scoped row lookup (defense in depth over forced RLS), the path
 * must match the generated project-file pattern, and the actual bytes
 * are re-validated as JPEG within the extraction budget before any
 * model call. The transport validator stays untouched for its
 * conversation-attachment contract.
 */

export interface ProjectPhotoFileRecord {
  id: string;
  projectId: string;
  fileType: string;
  fileName: string;
  storagePath: string | null;
}

export type ProjectPhotoFinder = (input: {
  orgId: string;
  projectId: string;
  fileId: string;
}) => Promise<ProjectPhotoFileRecord | null>;

/** Reads a stored object by bucket+path reference; null when absent. */
export type StoredObjectReader = (ref: {
  bucket: string;
  path: string;
}) => Promise<Uint8Array | null>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERATED_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

/** Mirror of web isGeneratedProjectFileStoragePath (app cannot import web). */
export function isGeneratedProjectPhotoPath(projectId: string, storagePath: string): boolean {
  if (!UUID_PATTERN.test(projectId)) return false;
  const prefix = `${projectId}/`;
  if (!storagePath.startsWith(prefix)) return false;
  return GENERATED_OBJECT_PATTERN.test(storagePath.slice(prefix.length));
}

function isJpeg(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  );
}

/**
 * Org-scoped ProjectFile lookup. Runs in its own short RLS session (the
 * intake route mounts before databaseSession, like /chat, so the Gemini
 * wait holds no pool connection); the explicit org predicate is defense
 * in depth — a foreign-org file is indistinguishable from a missing one.
 */
export const findProjectPhotoFile: ProjectPhotoFinder = async ({ orgId, projectId, fileId }) => {
  return runInDatabaseTransaction(basePrisma, async () => {
    const row = await prisma.projectFile.findFirst({
      where: { id: fileId, projectId, project: { orgId } },
      select: { id: true, projectId: true, fileType: true, fileName: true, storagePath: true },
    });
    return row ?? null;
  });
};

export interface ResolveProjectPhotoDeps {
  findFile?: ProjectPhotoFinder;
  readObject: StoredObjectReader;
}

/**
 * Resolve {projectId, fileId} into extraction input. Every refusal is a
 * typed MaterialIntakeExtractionError the controller maps to 4xx; sample
 * fixture data never masks a bad photo reference (extraction.ts posture).
 */
export async function resolveProjectPhotoForIntake(
  actor: { orgId: string; userId: string },
  input: { projectId: string; fileId: string; source: MaterialIntakeSource },
  deps: ResolveProjectPhotoDeps,
): Promise<MaterialIntakeInput & { attachment: ProjectPhotoAttachmentRef }> {
  const findFile = deps.findFile ?? findProjectPhotoFile;
  const file = await findFile({ orgId: actor.orgId, projectId: input.projectId, fileId: input.fileId });
  if (!file) {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_not_found",
      "That project photo could not be found.",
    );
  }
  if (file.fileType !== "photo") {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_not_photo",
      "Material intake reads project photos. Choose a photo file.",
    );
  }
  if (!file.storagePath) {
    // Legacy row: only a fileUrl locator exists. #870 — never fetch or
    // render it; the photo must be re-uploaded into stored form.
    throw new MaterialIntakeExtractionError(
      "extraction_photo_legacy_url",
      "That photo was saved before stored uploads and can't be read by Athena. Re-upload it to use material intake.",
    );
  }
  if (!isGeneratedProjectPhotoPath(input.projectId, file.storagePath)) {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_path_invalid",
      "That photo's stored reference is not recognized.",
    );
  }
  if (!/\.jpe?g$/i.test(file.storagePath)) {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_jpeg_only",
      "Material intake currently reads JPEG photos. Re-attach this photo as a JPEG.",
    );
  }
  const bytes = await deps.readObject({ bucket: ATHENA_PHOTO_BUCKET, path: file.storagePath });
  if (!bytes) {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_not_found",
      "That stored photo could not be found.",
    );
  }
  if (bytes.length > ATHENA_PHOTO_MAX_STORED_BYTES || !isJpeg(bytes)) {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_bytes_invalid",
      "Stored photo bytes are not a valid JPEG within the size limit.",
    );
  }
  const photoBase64 = Buffer.from(bytes).toString("base64");
  if (photoBase64.length > ATHENA_PHOTO_MAX_BASE64_CHARS) {
    throw new MaterialIntakeExtractionError(
      "extraction_photo_too_large",
      "This photo is too large for material intake (over about 0.5 MB). Attach a smaller JPEG copy, or use Note text instead.",
    );
  }
  return {
    source: input.source,
    photoBase64,
    // Reconciled conversation attachment reference, minted only here:
    // org ownership is proven by the lookup above and the bytes have
    // validated, so sizeBytes is the actual stored size. Readers must
    // re-resolve by ids through this same org-scoped lookup.
    attachment: {
      kind: "project_photo",
      bucket: ATHENA_PHOTO_BUCKET,
      projectId: input.projectId,
      fileId: input.fileId,
      path: file.storagePath,
      contentType: "image/jpeg",
      sizeBytes: bytes.length,
    },
  };
}

/**
 * Supabase Storage reader over the authenticated object endpoint, same
 * posture as documents/pdf-logo-storage.ts: pinned https Supabase origin,
 * service-role key in headers only, no redirects, streamed size cap,
 * JPEG content-type required. Returns null on any config/transport
 * problem so the caller surfaces photo_not_found rather than leaking
 * storage internals; the path only ever comes from the DB row above.
 */
export function createSupabaseStoredObjectReader(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): StoredObjectReader {
  return async ({ bucket, path }) => {
    if (bucket !== ATHENA_PHOTO_BUCKET) return null;
    const base = env.SUPABASE_URL?.trim();
    const secret = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!base || !secret) return null;
    let origin: URL;
    try {
      origin = new URL(base);
      if (
        origin.protocol !== "https:" ||
        origin.username ||
        origin.password ||
        origin.search ||
        origin.hash ||
        origin.pathname !== "/" ||
        !origin.hostname.endsWith(".supabase.co")
      ) {
        return null;
      }
    } catch {
      return null;
    }
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const resource = new URL(
      `/storage/v1/object/authenticated/${ATHENA_PHOTO_BUCKET}/${encodedPath}`,
      origin,
    );
    let response: Response;
    try {
      response = await fetchImpl(resource, {
        headers: { Authorization: `Bearer ${secret}`, apikey: secret },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return null;
    }
    if (!response.ok || !response.body) return null;
    const responseType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (responseType !== "image/jpeg") return null;
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > ATHENA_PHOTO_MAX_STORED_BYTES)) {
      return null;
    }
    const reader = response.body.getReader();
    const parts: Buffer[] = [];
    let count = 0;
    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) break;
        count += result.value.byteLength;
        if (count > ATHENA_PHOTO_MAX_STORED_BYTES) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        parts.push(Buffer.from(result.value));
      }
    } catch {
      return null;
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(parts);
  };
}
