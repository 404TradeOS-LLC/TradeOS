// Batch orchestration for project Documents upload.
//
// The server action owns every gate (session, tenant-scoped project
// visibility, crm.write permission) and the per-file storage/metadata write.
// This runner only sequences them: authorization runs once, before any file
// is touched, then each file is attempted independently so one failure never
// hides or rolls back the files that succeeded.

export type DocumentUploadResult = {
  fileName: string;
  status: "uploaded" | "failed";
  error?: string;
};

export const MAX_DOCUMENTS_PER_BATCH = 25;

export async function runDocumentUploadBatch<TFile extends { name: string }>(
  files: TFile[],
  dependencies: {
    authorize: () => Promise<void>;
    uploadOne: (file: TFile) => Promise<void>;
    describeError: (error: unknown, file: TFile) => string;
  },
): Promise<DocumentUploadResult[]> {
  // Throws on unauthorized / cross-tenant / read-only attempts; the caller
  // turns that into the form error and no file has been uploaded.
  await dependencies.authorize();

  const results: DocumentUploadResult[] = [];
  for (const file of files) {
    try {
      await dependencies.uploadOne(file);
      results.push({ fileName: file.name, status: "uploaded" });
    } catch (error) {
      results.push({
        fileName: file.name,
        status: "failed",
        error: dependencies.describeError(error, file),
      });
    }
  }
  return results;
}

export function summarizeDocumentUploadResults(results: DocumentUploadResult[]): {
  uploaded: number;
  failed: number;
  message: string;
} {
  const uploaded = results.filter((result) => result.status === "uploaded").length;
  const failed = results.length - uploaded;
  const message =
    failed === 0
      ? uploaded === 1
        ? "1 document uploaded."
        : `${uploaded} documents uploaded.`
      : uploaded === 0
        ? failed === 1
          ? "The document could not be uploaded."
          : `None of the ${failed} documents could be uploaded.`
        : `${uploaded} of ${results.length} documents uploaded. ${failed} failed — see the list below.`;
  return { uploaded, failed, message };
}
