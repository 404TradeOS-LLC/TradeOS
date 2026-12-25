import {
  createSupabaseStoredObjectReader,
  type StoredObjectReader,
} from "../athena-material-intake/storedPhoto";
import { ATHENA_PHOTO_BUCKET, type StoredPhotoReader } from "./types";

/**
 * Supabase Storage implementation of the athena-transport StoredPhotoReader
 * contract (#1581 left this as an injected seam).
 *
 * It deliberately reuses the material-intake reader (#1599) instead of
 * opening a second storage path: pinned https Supabase origin, service-role
 * key in headers only, no redirects, streamed 4 MB cap, JPEG content-type
 * required. That matches intake v1 (JPEG-only); PNG/WebP stored attachments
 * remain valid conversation references but resolveStoredPhotoForIntake
 * refuses them before any read.
 *
 * #870: the bucket is pinned here and the path only ever comes from a
 * validated stored reference or an org-scoped DB row — never a user URL.
 * Any other bucket returns null without touching storage.
 */
export function createSupabaseStoredPhotoReader(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): StoredPhotoReader {
  const readObject: StoredObjectReader = createSupabaseStoredObjectReader(env, fetchImpl);
  return {
    async read(ref) {
      if (ref.bucket !== ATHENA_PHOTO_BUCKET) return null;
      return readObject({ bucket: ATHENA_PHOTO_BUCKET, path: ref.path });
    },
  };
}
