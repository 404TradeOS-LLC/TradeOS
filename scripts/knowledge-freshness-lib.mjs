// Knowledge corpus freshness — pure logic (Dec 25 prep, dark).
//
// Mirrors the recheck windows in
// app/modules/knowledge-runtime/documentSearch.ts (§4): codes /
// ordinances / regulations / amendments 30 days; agency guidance,
// manufacturer guidance, and other 180 days. A document past its
// window is stale-labelled in citations, never hidden; this report
// exists so recheck work is scheduled before the label appears.
//
// Offline by construction: it reads the committed approved manifests
// (the exact reviewed bytes) and their digests.json pins. It never
// touches a database, never publishes, and cannot advance a
// sourceCheckedAt clock — only a reviewer-approved re-check manifest
// can do that. Live DB counts are the Settings Knowledge Engine
// panel's job; this report states corpus-as-committed, honestly.

export const RECHECK_WINDOW_DAYS = {
  regulation: 30,
  amendment: 30,
  ordinance: 30,
  "agency-guidance": 180,
  "manufacturer-guidance": 180,
  other: 180,
};

const DAY_MS = 86_400_000;

export function recheckDeadline(sourceCheckedAt, authorityKind) {
  const checked = Date.parse(sourceCheckedAt);
  if (!Number.isFinite(checked)) return null;
  const window = RECHECK_WINDOW_DAYS[authorityKind] ?? RECHECK_WINDOW_DAYS.other;
  return new Date(checked + window * DAY_MS);
}

/** fresh | due-soon (<=30d) | stale | undated */
export function freshnessState(document, now) {
  const deadline = recheckDeadline(document.sourceCheckedAt, document.authorityKind);
  if (!deadline) return { state: "undated", deadline: null, daysLeft: null };
  const daysLeft = Math.floor((deadline.getTime() - now.getTime()) / DAY_MS);
  const state = daysLeft < 0 ? "stale" : daysLeft <= 30 ? "due-soon" : "fresh";
  return { state, deadline: deadline.toISOString(), daysLeft };
}

/**
 * Summarize parsed manifests: [{ batch, file, manifest, pin }] where
 * pin is the digests.json entry (or null). Counts are measured from
 * the manifest bytes; pin mismatches are reported, never corrected.
 */
export function summarizeCorpus(entries, now = new Date()) {
  const batches = new Map();
  const problems = [];
  let documents = 0;
  let passages = 0;
  const byState = { fresh: 0, "due-soon": 0, stale: 0, undated: 0 };
  const byAuthority = {};
  let earliestDeadline = null;
  const staleDocuments = [];

  for (const { batch, file, manifest, pin } of entries) {
    const docs = Array.isArray(manifest?.documents) ? manifest.documents : [];
    const passageCount = docs.reduce(
      (sum, d) => sum + (Array.isArray(d.passages) ? d.passages.length : 0),
      0,
    );
    if (!pin) problems.push(`${batch}/${file}: no digests.json pin`);
    else {
      if (pin.documents !== docs.length)
        problems.push(`${batch}/${file}: pin documents ${pin.documents} != measured ${docs.length}`);
      if (pin.passages !== passageCount)
        problems.push(`${batch}/${file}: pin passages ${pin.passages} != measured ${passageCount}`);
    }
    const b = batches.get(batch) ?? { batch, manifests: 0, documents: 0, passages: 0, collections: new Set() };
    b.manifests += 1;
    b.documents += docs.length;
    b.passages += passageCount;
    if (manifest?.collectionKey) b.collections.add(manifest.collectionKey);
    batches.set(batch, b);
    documents += docs.length;
    passages += passageCount;

    for (const doc of docs) {
      const { state, deadline, daysLeft } = freshnessState(doc, now);
      byState[state] += 1;
      byAuthority[doc.authorityKind ?? "other"] = (byAuthority[doc.authorityKind ?? "other"] ?? 0) + 1;
      if (deadline && (!earliestDeadline || deadline < earliestDeadline)) earliestDeadline = deadline;
      if (state === "stale" || state === "undated") {
        staleDocuments.push({
          batch,
          documentId: doc.documentId,
          title: doc.title,
          authorityKind: doc.authorityKind,
          sourceCheckedAt: doc.sourceCheckedAt ?? null,
          deadline,
          daysLeft,
        });
      }
    }
  }

  return {
    generatedAt: now.toISOString(),
    totals: { manifests: entries.length, documents, passages },
    byState,
    byAuthority,
    earliestRecheckDeadline: earliestDeadline,
    batches: [...batches.values()].map((b) => ({ ...b, collections: [...b.collections].sort() })),
    problems,
    staleDocuments: staleDocuments.slice(0, 100),
    staleDocumentsTruncated: staleDocuments.length > 100,
    honestState:
      "Corpus-as-committed from reviewer-approved manifests. Publishing state per environment is proven only by knowledge-import acceptance runs; live counts come from the Settings Knowledge Engine panel. Held batches (scenarios, editorial, safety pair, manufacturer text, calculations) are not in these manifests and are not counted. This report cannot advance a recheck clock.",
  };
}
