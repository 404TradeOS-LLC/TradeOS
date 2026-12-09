import { createHash } from "node:crypto";
import { publicationSources } from "./athena-publications/sources";

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const PDF_SIGNATURE = Buffer.from("%PDF-");

export async function preparePublication(
  sourceKey: string,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
) {
  const source = publicationSources.find(({ key }) => key === sourceKey);
  if (!source) throw new Error("Unknown publication key");

  // Only the URL selected from the checked-in publisher list is fetched.
  // An operator reviews publisher URL changes before updating that list.
  const response = await fetchImpl(source.canonicalUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { Accept: "application/pdf" },
  });
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!response.ok || contentType !== "application/pdf") {
    await response.body?.cancel();
    throw new Error("Publisher did not return a successful PDF response");
  }

  const body = response.body;
  if (!body) throw new Error("Publisher response had no body");

  const hash = createHash("sha256");
  const header = Buffer.alloc(PDF_SIGNATURE.length);
  const reader = body.getReader();
  let bytes = 0;
  let readToEnd = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        readToEnd = true;
        break;
      }
      const headerBytes = header.length - bytes;
      if (headerBytes > 0) header.set(value.subarray(0, headerBytes), bytes);
      bytes += value.byteLength;
      if (bytes > MAX_PDF_BYTES) throw new Error("Publisher PDF exceeded the size limit");
      hash.update(value);
    }
  } finally {
    if (!readToEnd) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!header.equals(PDF_SIGNATURE)) throw new Error("Publisher response did not contain a PDF signature");

  const sourcePdfSha256 = hash.digest("hex");
  if (sourcePdfSha256 !== source.sourcePdfSha256) {
    throw new Error(`Publisher PDF changed (SHA-256 ${sourcePdfSha256}). Review the new revision before preparing it.`);
  }

  const { key, rights, publisher, ...document } = source;
  const { passage, ...metadata } = "passage" in document ? document : { ...document, passage: undefined };
  return {
    reviewStatus: "pending" as const,
    publisherSourceKey: key,
    publisherSourceOrigin: new URL(source.canonicalUrl).origin,
    publisher,
    rights,
    fetchedBytes: bytes,
    document: {
      ...metadata,
      sourceCheckedAt: now().toISOString(),
      passages: passage ? [{
        ...passage,
        passageOrdinal: 0,
      }] : [],
    },
  };
}

if (require.main === module) {
  const [sourceKey, ...extra] = process.argv.slice(2);
  if (!sourceKey || extra.length > 0) {
    console.error("Usage: npx ts-node scripts/prepare-athena-publications.ts <osha-3146|redgard-tds-104>");
    process.exitCode = 1;
  } else {
    preparePublication(sourceKey).then(
      (candidate) => console.log(JSON.stringify(candidate, null, 2)),
      (error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      },
    );
  }
}
