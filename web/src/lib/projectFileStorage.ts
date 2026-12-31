const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERATED_PROJECT_FILE_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

export interface ProjectFileStorageRecord {
  id: string;
  storagePath?: string | null;
  fileUrl?: string | null;
}

export interface StorageMutationResult {
  removed: boolean;
  reason: "removed" | "persisted" | "ambiguous" | "unexpected-path" | "no-storage-path" | "cleanup-failed";
}

export function isSafeProjectId(projectId: string): boolean {
  return UUID_PATTERN.test(projectId);
}

export function buildProjectFilePath(projectId: string, fileName: string): string {
  if (!isSafeProjectId(projectId)) {
    throw new Error("Invalid project id.");
  }

  const sanitizedName = fileName.replace(/[^a-zA-Z0-9._-]/g, "-") || "file";
  return `${projectId}/${crypto.randomUUID()}-${sanitizedName}`;
}

export function isGeneratedProjectFileStoragePath(projectId: string, storagePath: string): boolean {
  if (!isSafeProjectId(projectId)) return false;
  const prefix = `${projectId}/`;
  if (!storagePath.startsWith(prefix)) return false;
  return GENERATED_PROJECT_FILE_OBJECT_PATTERN.test(storagePath.slice(prefix.length));
}

// S075 legacy records: rows created before storagePath metadata carry only a
// fileUrl. When that URL points into the private project-files bucket, the
// object path embedded in it is the record's storage location — it must be
// served/deleted through the same pinned-path checks as managed rows, never
// rendered as a direct (guessed/public/signed) storage URL.
const PROJECT_FILES_OBJECT_PATH_PATTERN =
  /^\/storage\/v1\/object\/(?:public|authenticated|sign)\/project-files\/(.+)$/;

export function extractProjectFilesBucketPath(fileUrl: string | null | undefined): string | null {
  if (!fileUrl) return null;
  let url: URL;
  try {
    url = new URL(fileUrl);
  } catch {
    return null;
  }
  const match = PROJECT_FILES_OBJECT_PATH_PATTERN.exec(url.pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function isTrustedLegacyStorageUrl(fileUrl: string): boolean {
  // Origin-pinned to this deployment's configured Supabase project (same
  // rule as backend metadata-create containment): a legacy URL naming a
  // different Supabase project must never resolve against the local bucket,
  // and a missing/invalid configuration fails closed.
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!configured) return false;
  let expectedOrigin: string;
  let url: URL;
  try {
    expectedOrigin = new URL(configured).origin;
    url = new URL(fileUrl);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    url.origin === expectedOrigin
  );
}

export type ProjectFileStorageResolution =
  | { kind: "managed"; storagePath: string }
  | { kind: "unexpected-path" }
  | { kind: "no-storage-path" };

// Single resolution rule for read (proxy) and delete: a managed storagePath
// wins; a legacy bucket URL resolves only when it is a trusted Supabase URL
// naming a generated object inside this project's namespace. Bucket-shaped
// URLs that are cross-project, malformed, or untrusted are unexpected-path
// (fail closed, never removed, never rendered direct); genuinely external
// legacy URLs have no storage object to manage.
export function resolveProjectFileStorage(
  projectId: string,
  file: { storagePath?: string | null; fileUrl?: string | null }
): ProjectFileStorageResolution {
  if (file.storagePath) {
    return isGeneratedProjectFileStoragePath(projectId, file.storagePath)
      ? { kind: "managed", storagePath: file.storagePath }
      : { kind: "unexpected-path" };
  }
  const legacyPath = extractProjectFilesBucketPath(file.fileUrl);
  if (legacyPath === null) return { kind: "no-storage-path" };
  if (
    file.fileUrl &&
    isTrustedLegacyStorageUrl(file.fileUrl) &&
    isGeneratedProjectFileStoragePath(projectId, legacyPath)
  ) {
    return { kind: "managed", storagePath: legacyPath };
  }
  return { kind: "unexpected-path" };
}

async function removeStorageOrThrow(
  storagePath: string,
  removeStorage: (storagePath: string) => Promise<void>
): Promise<StorageMutationResult> {
  try {
    await removeStorage(storagePath);
    return { removed: true, reason: "removed" };
  } catch (error) {
    // Metadata is already deleted, so this is a partial deletion, not a
    // failed one: report it distinctly instead of throwing, since a
    // retry would fail at the metadata lookup before cleanup could run.
    // Orphan reconciliation owns removing the remaining object; log the
    // cause and path so an operator can reconcile that exact object.
    console.warn("storage cleanup failed after metadata deletion", {
      storagePath,
      message: error instanceof Error ? error.message : String(error),
    });
    return { removed: false, reason: "cleanup-failed" };
  }
}

export async function cleanupUploadedProjectFileAfterMetadataFailure(options: {
  projectId: string;
  storagePath: string;
  listProjectFiles: () => Promise<ProjectFileStorageRecord[]>;
  removeStorage: (storagePath: string) => Promise<void>;
}): Promise<StorageMutationResult> {
  let projectFiles: ProjectFileStorageRecord[];
  try {
    projectFiles = await options.listProjectFiles();
  } catch {
    return { removed: false, reason: "ambiguous" };
  }

  if (projectFiles.some((projectFile) => projectFile.storagePath === options.storagePath)) {
    return { removed: false, reason: "persisted" };
  }

  // A failed metadata POST can still be committing after the client observes the
  // error. An immediate empty list therefore cannot prove non-persistence. Keep
  // the Storage object so a late metadata commit can never point at deleted data.
  // Orphan reconciliation can remove it later once non-persistence is durable.
  return { removed: false, reason: "ambiguous" };
}

export async function deleteAuthorizedProjectFileStorage(options: {
  projectId: string;
  fileId: string;
  listProjectFiles: () => Promise<ProjectFileStorageRecord[]>;
  deleteMetadata: () => Promise<void>;
  removeStorage: (storagePath: string) => Promise<void>;
}): Promise<StorageMutationResult> {
  const projectFiles = await options.listProjectFiles();
  const projectFile = projectFiles.find((file) => file.id === options.fileId);
  if (!projectFile) {
    throw new Error("Project file not found.");
  }

  await options.deleteMetadata();

  const resolution = resolveProjectFileStorage(options.projectId, projectFile);
  if (resolution.kind !== "managed") {
    return { removed: false, reason: resolution.kind };
  }

  return removeStorageOrThrow(resolution.storagePath, options.removeStorage);
}
