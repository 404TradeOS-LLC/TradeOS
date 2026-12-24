const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERATED_PROJECT_FILE_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

export interface ProjectFileStorageRecord {
  id: string;
  storagePath?: string | null;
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

  if (!projectFile.storagePath) {
    return { removed: false, reason: "no-storage-path" };
  }
  if (!isGeneratedProjectFileStoragePath(options.projectId, projectFile.storagePath)) {
    return { removed: false, reason: "unexpected-path" };
  }

  return removeStorageOrThrow(projectFile.storagePath, options.removeStorage);
}
