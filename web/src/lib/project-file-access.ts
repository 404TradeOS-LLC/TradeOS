import { extractProjectFilesBucketPath } from "./projectFileStorage.ts";

interface ProjectFileAccessRecord {
  id: string;
  fileUrl: string;
  storagePath: string | null;
}

export function buildProjectFileAccessUrl(projectId: string, file: ProjectFileAccessRecord): string {
  // Managed rows and legacy rows whose saved URL points into the private
  // project-files bucket both go through the authenticated same-origin
  // proxy; a direct storage URL is never rendered (S075). Only genuinely
  // external legacy URLs are preserved as saved.
  if (file.storagePath || extractProjectFilesBucketPath(file.fileUrl) !== null) {
    return `/api/project-files/${encodeURIComponent(projectId)}/${encodeURIComponent(file.id)}`;
  }

  return file.fileUrl;
}
