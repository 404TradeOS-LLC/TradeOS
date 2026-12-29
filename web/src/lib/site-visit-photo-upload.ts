/**
 * Site Visit photo transport limits and client-side preparation.
 *
 * The server-action request body is capped at 4.25MB
 * (web/next.config.ts `bodySizeLimit`, under the hosted function payload
 * cap), so photos can never ride one combined request: the old promise of
 * "4 photos, 6MB each" in a single FormData was rejected before any
 * validation ran (whole-app audit Dec 27, 2026, finding 1). The honest
 * contract is: save the visit first (notes only), then one bounded request
 * per photo, each photo downscaled/re-encoded on the device first.
 */

/** Photos accepted per Finish Visit save; each uploads in its own request. */
export const MAX_SITE_VISIT_PHOTOS = 12;

/**
 * Hard cap for one uploaded (post-downscale) photo. Must stay under the
 * 4.25MB server-action body limit with room for multipart overhead.
 */
export const MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES = 4 * 1024 * 1024;

/**
 * Largest original the client will try to decode/downscale. Bounds memory
 * on a phone; anything bigger is refused by name before upload.
 */
export const MAX_SITE_VISIT_PHOTO_SOURCE_BYTES = 25 * 1024 * 1024;

/** Longest edge after downscale — legible for estimating, small on LTE. */
export const SITE_VISIT_PHOTO_MAX_EDGE_PX = 1600;

export type SiteVisitPhotoCandidate = {
  name: string;
  type: string;
  size: number;
};

/** Image types the server accepts for a site-visit photo (never SVG). */
export function isAcceptedSiteVisitPhotoType(type: string): boolean {
  return type.startsWith("image/") && type !== "image/svg+xml";
}

/**
 * Per-file selection validation, shared by the form (before any request)
 * and mirrored by the server action. Returns one message per problem,
 * naming the file so a partial failure is never a mystery.
 */
export function validateSiteVisitPhotoSelection(
  files: readonly SiteVisitPhotoCandidate[],
): string[] {
  const errors: string[] = [];
  if (files.length > MAX_SITE_VISIT_PHOTOS) {
    errors.push(
      `Select up to ${MAX_SITE_VISIT_PHOTOS} photos per save — ${files.length} are selected. Remove ${files.length - MAX_SITE_VISIT_PHOTOS} and finish again; you can add more photos by editing the visit.`,
    );
  }
  for (const file of files) {
    if (!isAcceptedSiteVisitPhotoType(file.type)) {
      errors.push(`${file.name}: photos must be image files (JPEG, PNG, WebP, or HEIC).`);
    } else if (file.size === 0) {
      errors.push(`${file.name}: this file is empty.`);
    } else if (file.size > MAX_SITE_VISIT_PHOTO_SOURCE_BYTES) {
      errors.push(
        `${file.name}: this photo is larger than 25MB, too large to resize on this device. Pick a smaller copy.`,
      );
    }
  }
  return errors;
}

/** Dimensions after fitting within `maxEdge` on the longest side. */
export function computeDownscaleDimensions(
  width: number,
  height: number,
  maxEdge: number = SITE_VISIT_PHOTO_MAX_EDGE_PX,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function jpegFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, "") || "site-visit-photo";
  return `${base}.jpg`;
}

async function decodeImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      // Respect EXIF orientation so portrait jobsite photos stay portrait.
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      return createImageBitmap(file);
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/**
 * Downscale + JPEG re-encode one photo on the device so it fits the
 * per-photo request cap. Re-encoding also converts HEIC (where the browser
 * can decode it, e.g. Safari) to a JPEG every browser can display.
 *
 * Fallback: if decoding fails but the original is already a browser-safe
 * type within the upload cap, upload the original unchanged. Otherwise
 * throw a per-photo error naming the file — the caller keeps the visit and
 * the other photos, and retries only the failures.
 */
export async function prepareSiteVisitPhoto(file: File): Promise<File> {
  let decoded: ImageBitmap | HTMLImageElement;
  try {
    decoded = await decodeImage(file);
  } catch {
    const browserSafe = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
    if (browserSafe && file.size <= MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES) return file;
    throw new Error(
      "this photo could not be resized on this device (HEIC needs Safari). Convert it to JPEG and retry — the visit and other photos are saved.",
    );
  }

  try {
    const sourceWidth = "naturalWidth" in decoded ? decoded.naturalWidth : decoded.width;
    const sourceHeight = "naturalHeight" in decoded ? decoded.naturalHeight : decoded.height;
    // Step down quality, then edge length, until the JPEG fits the cap.
    const attempts: Array<{ maxEdge: number; quality: number }> = [
      { maxEdge: SITE_VISIT_PHOTO_MAX_EDGE_PX, quality: 0.82 },
      { maxEdge: SITE_VISIT_PHOTO_MAX_EDGE_PX, quality: 0.68 },
      { maxEdge: 1280, quality: 0.68 },
      { maxEdge: 1024, quality: 0.6 },
    ];
    for (const attempt of attempts) {
      const { width, height } = computeDownscaleDimensions(sourceWidth, sourceHeight, attempt.maxEdge);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) break;
      // JPEG has no transparency: flatten onto white instead of black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(decoded, 0, 0, width, height);
      const blob = await canvasToJpeg(canvas, attempt.quality);
      if (blob && blob.size <= MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES) {
        return new File([blob], jpegFileName(file.name), { type: "image/jpeg" });
      }
    }
    throw new Error(
      "this photo is still over 4MB after resizing. Pick a smaller copy and retry — the visit and other photos are saved.",
    );
  } finally {
    if ("close" in decoded) decoded.close();
  }
}
