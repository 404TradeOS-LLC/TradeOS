import "server-only";

import type { ProjectFile } from "@/lib/api";
import { buildProjectFileAccessUrl } from "@/lib/project-file-access";
import { extractProjectFilesBucketPath } from "@/lib/projectFileStorage";
import { PROJECT_FILES_BUCKET } from "@/lib/storage-visibility";

export { PROJECT_FILES_BUCKET };

export interface ProjectFileAsset extends ProjectFile {
  accessUrl: string;
  accessMode: "public" | "private-proxy" | "legacy";
}

export function isPublicStorageBucket() {
  // Pinned private (audit finding 10): the declared bucket is private and
  // every read goes through the authenticated proxy. The former
  // SUPABASE_STORAGE_BUCKET_PUBLIC opt-in could silently switch reads to
  // unauthenticated public URLs; it is no longer read.
  return false;
}

export function buildStorageObjectUrl(bucket: string, path: string, isPublicBucket: boolean) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL is not configured.");
  }

  const objectAccessSegment = isPublicBucket ? "public" : "authenticated";
  return `${supabaseUrl}/storage/v1/object/${objectAccessSegment}/${bucket}/${path}`;
}

export function resolveProjectFileAssets(projectId: string, projectFiles: ProjectFile[]): ProjectFileAsset[] {
  const bucket = PROJECT_FILES_BUCKET;
  const isPublicBucket = isPublicStorageBucket();

  return projectFiles.map((file) => {
    if (!file.storagePath && extractProjectFilesBucketPath(file.fileUrl) === null) {
      // Genuinely external legacy URL: no managed storage object exists.
      return {
        ...file,
        accessUrl: file.fileUrl,
        accessMode: "legacy" as const,
      };
    }

    if (!file.storagePath) {
      // Legacy bucket row (S075): the saved URL names a private-bucket
      // object, so it is served through the authenticated proxy like a
      // managed row — the direct storage URL is never rendered.
      return {
        ...file,
        accessUrl: buildProjectFileAccessUrl(projectId, file),
        accessMode: "private-proxy" as const,
      };
    }

    if (isPublicBucket) {
      return {
        ...file,
        accessUrl: buildStorageObjectUrl(bucket, file.storagePath, true),
        accessMode: "public" as const,
      };
    }

    return {
      ...file,
      accessUrl: buildProjectFileAccessUrl(projectId, file),
      accessMode: "private-proxy" as const,
    };
  });
}
