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

/**
 * Runtime label state, mirroring freshnessForPassage in
 * documentSearch.ts: the citation label a passage actually carries
 * can diverge from its recheck clock (Indiana electrical transition
 * / governing edition, superseded plumbing amendment, missing
 * effective start, future check). The report splits clock state
 * from runtime state so "788 stale by clock" is never read as the
 * runtime stale count (data audit Jan 1, 2027).
 * current | stale | unverified
 */
export function runtimeState(document, now) {
  const title = document.title ?? "";
  const effective = (document.effectiveFrom ?? "").slice(0, 10) || null;
  const today = now.toISOString().slice(0, 10);
  if (/^675 IAC 16-1\.4-/.test(title) && effective === null) return "unverified";
  if (/^675 IAC 17-1\.9-/.test(title) && effective !== null && effective >= "2026-11-22" && today < "2027-05-17")
    return "unverified";
  if (/^675 IAC 16-1\.4-/.test(title) && effective !== null && effective < "2026-11-27" && !title.includes("LSA #26-128"))
    return "stale";
  if (/^675 IAC 17-1\.8-/.test(title) && effective !== null && effective <= "2009-08-26" && today >= "2027-05-17")
    return "stale";
  const checked = Date.parse(document.sourceCheckedAt);
  if (!Number.isFinite(checked)) return "unverified";
  if (["regulation", "amendment", "ordinance"].includes(document.authorityKind) && effective === null)
    return "unverified";
  if (checked > now.getTime()) return "unverified";
  const window = RECHECK_WINDOW_DAYS[document.authorityKind] ?? RECHECK_WINDOW_DAYS.other;
  return now.getTime() - checked > window * DAY_MS ? "stale" : "current";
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
 * Revision identity for duplicate collapse: one document in one
 * scope (jurisdiction + applicability tags, mirroring the
 * importer's sameScope). A re-check batch recommits the same
 * documentIds with a later sourceCheckedAt; counting both copies
 * double-counts the corpus and keeps the superseded copy's stale
 * deadline in the headline clock after the re-check publishes
 * (CodeRabbit on PR #1842). Headline aggregates therefore run over
 * the latest-checked revision per document/scope — but only among
 * approval-eligible batches (registered in batch-registry.json).
 * An excluded/pending batch (staging-only, exact-digest or
 * production approval outstanding) must never replace the headline
 * clock before approval: its documents are reported separately as
 * pendingApproval, per-batch counts stay raw so both manifest sets
 * remain visible, and collapsed earlier eligible revisions are
 * reported by batch. This is still corpus-as-committed: a
 * committed re-check that has not published to an environment does
 * not make that environment fresh — publishing state is proven
 * only by import acceptance.
 */
function revisionKey(doc) {
  const tags = [...(doc.applicabilityTags ?? [])].map((t) => String(t).toLowerCase()).sort();
  return [doc.documentId ?? "", String(doc.jurisdictionKey ?? "").toLowerCase(), tags.join(",")].join("\0");
}

function revisionRank(doc) {
  const checked = Date.parse(doc.sourceCheckedAt);
  return [
    Number.isFinite(checked) ? checked : -Infinity,
    doc.publishedOn ?? doc.effectiveFrom ?? "",
    doc.revisionId ?? "",
  ];
}

function isLaterRevision(candidate, incumbent) {
  const a = revisionRank(candidate);
  const b = revisionRank(incumbent);
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/**
 * Summarize parsed manifests: [{ batch, file, manifest, pin }] where
 * pin is the digests.json entry (or null). Counts are measured from
 * the manifest bytes; pin mismatches are reported, never corrected.
 * `totals.documents`/`passages` are unique latest revisions among
 * approval-eligible entries (`eligible !== false`; the report
 * loader sets it from batch-registry.json registration — excluded
 * or unregistered batches are pending, never headline winners).
 * `totals.committedDocuments`/`committedPassages` are the raw
 * committed sums across every batch, duplicates included, and
 * `pendingApproval` summarizes the ineligible set separately.
 */
export function summarizeCorpus(entries, now = new Date()) {
  const batches = new Map();
  const problems = [];
  let committedDocuments = 0;
  let committedPassages = 0;
  const latestByRevision = new Map();
  const committedRevisions = [];
  const byState = { fresh: 0, "due-soon": 0, stale: 0, undated: 0 };
  const byRuntimeState = { current: 0, stale: 0, unverified: 0 };
  const clockRuntimeDivergences = [];
  let clockRuntimeDivergenceTotal = 0;
  const byAuthority = {};
  let earliestDeadline = null;
  const staleDocuments = [];

  const pendingRevisions = [];
  for (const { batch, file, manifest, pin, eligible } of entries) {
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
    committedDocuments += docs.length;
    committedPassages += passageCount;
    for (const doc of docs) {
      const entry = { batch, file, doc };
      if (eligible === false) {
        pendingRevisions.push(entry);
        continue;
      }
      committedRevisions.push(entry);
      const key = revisionKey(doc);
      const incumbent = latestByRevision.get(key);
      if (!incumbent || isLaterRevision(doc, incumbent.doc)) latestByRevision.set(key, entry);
    }
  }

  const duplicateRevisions = [];
  const duplicateRevisionsByBatch = {};
  for (const entry of committedRevisions) {
    const winner = latestByRevision.get(revisionKey(entry.doc));
    if (winner === entry) continue;
    duplicateRevisionsByBatch[entry.batch] = (duplicateRevisionsByBatch[entry.batch] ?? 0) + 1;
    if (duplicateRevisions.length < 100) {
      duplicateRevisions.push({
        batch: entry.batch,
        documentId: entry.doc.documentId,
        title: entry.doc.title,
        sourceCheckedAt: entry.doc.sourceCheckedAt ?? null,
        supersededByBatch: winner.batch,
        supersededBySourceCheckedAt: winner.doc.sourceCheckedAt ?? null,
      });
    }
  }
  const duplicateRevisionCount = committedRevisions.length - latestByRevision.size;
  let documents = 0;
  let passages = 0;
  for (const { batch, doc } of latestByRevision.values()) {
    documents += 1;
    passages += Array.isArray(doc.passages) ? doc.passages.length : 0;
    const { state, deadline, daysLeft } = freshnessState(doc, now);
    byState[state] += 1;
    const runtime = runtimeState(doc, now);
    byRuntimeState[runtime] += 1;
    const clockAsRuntime = state === "stale" ? "stale" : state === "undated" ? "unverified" : "current";
    if (clockAsRuntime !== runtime) clockRuntimeDivergenceTotal += 1;
    if (clockAsRuntime !== runtime && clockRuntimeDivergences.length < 100) {
      clockRuntimeDivergences.push({
        batch, documentId: doc.documentId, title: doc.title,
        clockState: state, runtimeState: runtime,
      });
    }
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

  const pendingApproval = {
    documents: pendingRevisions.length,
    passages: pendingRevisions.reduce(
      (sum, { doc }) => sum + (Array.isArray(doc.passages) ? doc.passages.length : 0),
      0,
    ),
    byBatch: {},
    byState: { fresh: 0, "due-soon": 0, stale: 0, undated: 0 },
  };
  for (const { batch, doc } of pendingRevisions) {
    pendingApproval.byBatch[batch] = (pendingApproval.byBatch[batch] ?? 0) + 1;
    pendingApproval.byState[freshnessState(doc, now).state] += 1;
  }

  return {
    generatedAt: now.toISOString(),
    totals: {
      manifests: entries.length,
      documents,
      passages,
      committedDocuments,
      committedPassages,
      duplicateRevisionsCollapsed: duplicateRevisionCount,
    },
    duplicateRevisions,
    duplicateRevisionsByBatch,
    pendingApproval,
    byState,
    byRuntimeState,
    clockRuntimeDivergences,
    clockRuntimeDivergenceTotal,
    byAuthority,
    earliestRecheckDeadline: earliestDeadline,
    batches: [...batches.values()].map((b) => ({ ...b, collections: [...b.collections].sort() })),
    problems,
    staleDocuments: staleDocuments.slice(0, 100),
    staleDocumentsTruncated: staleDocuments.length > 100,
    honestState:
      "Corpus-as-committed from reviewer-approved manifests. Headline counts and clocks run over the latest-checked revision per document/scope among approval-eligible (registered) batches only; earlier eligible revisions recommitted by a re-check batch are collapsed and reported separately (duplicateRevisionsByBatch), excluded/pending batches are summarized separately as pendingApproval and never replace the headline clock before approval, and per-batch counts stay raw. A committed re-check does not make an environment fresh until it publishes there: publishing state per environment is proven only by knowledge-import acceptance runs; live counts come from the Settings Knowledge Engine panel. Held batches (scenarios, editorial, safety pair, manufacturer text, calculations) are not in these manifests and are not counted. This report cannot advance a recheck clock.",
  };
}
