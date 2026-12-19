// The one declared Storage bucket (audit finding 10, Step 5): pinned in code,
// never env-overridable. Every other storage path (brand assets, receipts,
// PDF logo) already hardcodes this bucket; the former
// NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET / SUPABASE_STORAGE_BUCKET_PUBLIC reads
// only let project-file behavior diverge from the audited private shape, so
// they were removed rather than asserted. A deployment that set them to
// anything else was already split-brained against the rest of the system.
export const PROJECT_FILES_BUCKET = "project-files";

export function isPublicStorageBucketValue(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}
