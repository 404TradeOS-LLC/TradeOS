import { isRegistryEntryFresh, revalidateBy, SOURCE_AUTHORITY_REGISTRY } from "../athena-kernel/sourceRegistry";

export function getSourceReviews(now = new Date()) {
  return SOURCE_AUTHORITY_REGISTRY.map((entry) => ({
    id: entry.id,
    title: entry.title,
    authority: entry.authority,
    state: entry.status === "reviewed" && !isRegistryEntryFresh(entry, now) ? "stale" as const : entry.status,
    dataAsOf: entry.asOfDate ?? null,
    lastReviewedAt: entry.reviewedAt ?? null,
    revalidateBy: entry.status === "reviewed" ? revalidateBy(entry) : null,
  }));
}
