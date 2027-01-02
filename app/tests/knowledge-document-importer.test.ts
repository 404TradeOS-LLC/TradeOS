import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  DOCUMENT_IMPORT_MAX_BODY_CHARS,
  DocumentImportError,
  documentHashForPassages,
  documentManifestSchema,
  documentPublishTimeoutMs,
  manifestDigest,
  passageHashForEntry,
  planDocumentPublish,
  publishDocumentManifest,
  supersessionCutoffDate,
  validateDocumentManifest,
  withdrawDocumentRevision,
  type DocumentImportClient,
  type DocumentManifest,
  type DocumentPassageEntry,
  type ExistingDocumentRevision,
} from "../modules/knowledge-runtime/documentImporter";

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const REV_ID = "22222222-2222-4222-8222-222222222222";
const REV_ID_2 = "33333333-3333-4333-8333-333333333333";
const PASSAGE_ID_1 = "44444444-4444-4444-8444-444444444444";
const PASSAGE_ID_2 = "55555555-5555-4555-8555-555555555555";

function passageEntry(overrides: Partial<DocumentPassageEntry> = {}): DocumentPassageEntry {
  const base: DocumentPassageEntry = {
    passageId: PASSAGE_ID_1,
    passageOrdinal: 0,
    sourceLocator: "1926.451(g)(1)",
    bodyText: "Each employee on a scaffold more than 10 feet above a lower level shall be protected from falling.",
    passageSha256: "",
  };
  const entry = { ...base, ...overrides };
  entry.passageSha256 = passageHashForEntry(entry);
  return entry;
}

function validManifest(): DocumentManifest {
  const passages = [
    passageEntry(),
    passageEntry({
      passageId: PASSAGE_ID_2,
      passageOrdinal: 1,
      sourceLocator: "1926.451(g)(2)",
      bodyText: "Guardrails shall be installed along all open sides and ends of scaffolds.",
    }),
  ];
  return {
    manifestVersion: 1,
    collectionKey: "osha-1926",
    publisherSourceKey: "osha",
    publisherSourceOrigin: "https://www.osha.gov",
    publisher: "Occupational Safety and Health Administration",
    approvedBy: "Forge (reviewer sign-off recorded in the manifest)",
    approvedAt: "2026-12-04T10:00:00.000Z",
    approvalRef: "AIE-011-staging-batch-1",
    exclusions: [],
    documents: [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        title: "OSHA 1926.451 — Scaffolds, general requirements",
        canonicalUrl: "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.451",
        authorityKind: "regulation",
        language: "en",
        tradeTags: ["scaffolding"],
        productKeys: [],
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
        edition: null,
        publishedOn: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: null,
        documentSha256: documentHashForPassages(passages),
        sourceCheckedAt: "2026-12-01T10:00:00.000Z",
        passages,
      },
    ],
  };
}

/**
 * Stored passage rows for a manifest, as the live publish query
 * returns them after that manifest was published (one row per
 * passage, content columns populated).
 */
function storedRowsFor(
  manifestInput: DocumentManifest,
  overrides: Partial<ExistingDocumentRevision> = {},
): ExistingDocumentRevision[] {
  const manifest = documentManifestSchema.parse(manifestInput);
  const digest = manifestDigest(manifest);
  return manifest.documents.flatMap((doc) =>
    doc.passages.map((passage) => ({
      documentId: doc.documentId,
      revisionId: doc.revisionId,
      manifestSha256: digest,
      publicationState: "current",
      orderDate: doc.publishedOn ?? doc.effectiveFrom,
      effectiveFrom: doc.effectiveFrom,
      effectiveTo: doc.effectiveTo,
      jurisdictionKey: doc.jurisdictionKey,
      applicabilityTags: doc.applicabilityTags,
      sourceCheckedAt: doc.sourceCheckedAt,
      publisherSourceKey: manifest.publisherSourceKey,
      publisher: manifest.publisher,
      title: doc.title,
      canonicalUrl: doc.canonicalUrl,
      authorityKind: doc.authorityKind,
      language: doc.language,
      tradeTags: doc.tradeTags,
      productKeys: doc.productKeys,
      edition: doc.edition,
      publishedOn: doc.publishedOn,
      documentSha256: doc.documentSha256,
      passageId: passage.passageId,
      passageOrdinal: passage.passageOrdinal,
      sourceLocator: passage.sourceLocator,
      passageSha256: passage.passageSha256,
      ...overrides,
    })),
  );
}

describe("validateDocumentManifest (offline dry run)", () => {
  test("accepts a well-formed manifest and reports a stable digest", () => {
    const manifest = validManifest();
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(result.digest).toBe(manifestDigest(documentManifestSchema.parse(manifest)));
    expect(result.documentCount).toBe(1);
    expect(result.passageCount).toBe(2);
  });

  // Trusted publisher (AIE-011, CodeRabbit round on PR #1280): the
  // manifest declares one trusted origin and every canonical URL must
  // be served from exactly that host.
  test("quarantines a canonical URL on an unrelated host as untrusted-publisher", () => {
    const manifest = validManifest();
    manifest.documents[0].canonicalUrl =
      "https://example.invalid/laws-regs/regulations/standardnumber/1926/1926.451";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("untrusted-publisher");
    expect(result.details.join(" ")).toContain("example.invalid");
    expect(result.details.join(" ")).toContain("www.osha.gov");
  });

  test("quarantines a subdomain of the trusted publisher host", () => {
    // A subdomain is a different host: approved alternate origins
    // are separate manifests, not exceptions.
    const manifest = validManifest();
    manifest.documents[0].canonicalUrl =
      "https://guides.osha.gov/laws-regs/regulations/standardnumber/1926/1926.451";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("untrusted-publisher");
  });

  test("quarantines a canonical URL with embedded credentials even when the host matches", () => {
    const manifest = validManifest();
    manifest.documents[0].canonicalUrl =
      "https://attacker@www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.451";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("untrusted-publisher");
  });

  test("quarantines a non-http(s) canonical URL", () => {
    const manifest = validManifest();
    manifest.documents[0].canonicalUrl =
      "ftp://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.451";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("untrusted-publisher");
  });

  test("accepts a canonical URL on the trusted host with a different path and port", () => {
    // Host equality ignores port and path: the same publisher's
    // other pages are still its pages.
    const manifest = validManifest();
    manifest.documents[0].canonicalUrl = "https://www.osha.gov:8443/other/page";
    expect(validateDocumentManifest(manifest).ok).toBe(true);
  });

  test("missing publisherSourceOrigin fails schema validation", () => {
    const manifest = validManifest() as unknown as Record<string, unknown>;
    delete manifest.publisherSourceOrigin;
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("schema");
  });

  test("digest is stable under key order (canonical JSON)", () => {
    const a = validManifest();
    const b = validManifest();
    // Rebuild with keys in a different insertion order.
    const reordered: DocumentManifest = {
      documents: b.documents,
      exclusions: b.exclusions,
      manifestVersion: b.manifestVersion,
      collectionKey: b.collectionKey,
      publisherSourceKey: b.publisherSourceKey,
      publisherSourceOrigin: b.publisherSourceOrigin,
      publisher: b.publisher,
      approvedBy: b.approvedBy,
      approvedAt: b.approvedAt,
      approvalRef: b.approvalRef,
    };
    expect(validateDocumentManifest(a)).toEqual(validateDocumentManifest(reordered));
  });

  test("tampered passage hash quarantines as hash-mismatch", () => {
    const manifest = validManifest();
    manifest.documents[0].passages[0].passageSha256 = "0".repeat(64);
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("hash-mismatch");
    expect(result.details.join(" ")).toContain(PASSAGE_ID_1);
  });

  test("tampered document hash quarantines as hash-mismatch", () => {
    const manifest = validManifest();
    manifest.documents[0].documentSha256 = "0".repeat(64);
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("hash-mismatch");
  });

  test("duplicate passage id quarantines as duplicate-id", () => {
    const manifest = validManifest();
    manifest.documents[0].passages[1].passageId = PASSAGE_ID_1;
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("duplicate-id");
  });

  test("duplicate passage ordinal quarantines as duplicate-ordinal", () => {
    const manifest = validManifest();
    manifest.documents[0].passages[1].passageOrdinal = 0;
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("duplicate-ordinal");
  });

  test("two revisions of one document in one manifest quarantines as duplicate-id", () => {
    const manifest = validManifest();
    const second = JSON.parse(JSON.stringify(manifest.documents[0])) as DocumentManifest["documents"][number];
    second.revisionId = REV_ID_2;
    second.passages = second.passages.map((p, i) => ({
      ...p,
      passageId: `66666666-6666-4666-8666-66666666666${i}`,
      passageSha256: passageHashForEntry(p),
    }));
    second.documentSha256 = documentHashForPassages(second.passages);
    manifest.documents.push(second);
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("duplicate-id");
  });

  test("effective interval ending before it starts quarantines as invalid-dates", () => {
    const manifest = validManifest();
    manifest.documents[0].effectiveFrom = "2021-01-01";
    manifest.documents[0].effectiveTo = "2020-01-01";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid-dates");
  });

  test("a document with no date at all quarantines as invalid-dates", () => {
    const manifest = validManifest();
    manifest.documents[0].publishedOn = null;
    manifest.documents[0].effectiveFrom = null;
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid-dates");
  });

  test("a future sourceCheckedAt quarantines as invalid-dates", () => {
    // A check dated after now cannot have happened yet: the
    // manifest is quarantined, not published — the claim builder
    // and search would otherwise treat the passage as documented
    // on a check that never occurred.
    const manifest = validManifest();
    manifest.documents[0].sourceCheckedAt = "2026-12-10T10:00:00.000Z";
    const result = validateDocumentManifest(manifest, new Date("2026-12-06T12:00:00Z"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid-dates");
  });

  test("a future approvedAt quarantines as invalid-dates", () => {
    // CodeRabbit round 5 on PR #1280: an approval dated after the
    // validation clock cannot have happened yet — publish would
    // otherwise mark the rows `approved` immediately on an approval
    // that is still in the future.
    const manifest = validManifest();
    manifest.approvedAt = "2026-12-10T10:00:00.000Z";
    const result = validateDocumentManifest(manifest, new Date("2026-12-06T12:00:00Z"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid-dates");
    expect(result.details.join(" ")).toContain("approvedAt");
  });

  test("an unknown manifest field quarantines as schema before hashing", () => {
    // CodeRabbit round 5 on PR #1280: a typo such as `effectiveTo2`
    // must not be silently dropped while `effectiveTo` defaults to
    // null — the dry run would otherwise report success with the
    // same digest as an intentionally open-ended manifest, and
    // publish would store an open-ended interval.
    const manifest = validManifest() as unknown as Record<string, unknown>;
    const docs = manifest.documents as Record<string, unknown>[];
    docs[0].effectiveTo2 = "2026-12-31";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("schema");
    expect(result.details.join(" ")).toContain("effectiveTo2");
  });

  test("parsing normalizes the us-federal alias to the canonical US key", () => {
    // CodeRabbit round 5 on PR #1280: the fixture manifest writes
    // `us-federal`; Athena scopes by `US`. The parsed (and stored)
    // key must be the canonical one, or a scoped Indiana question
    // could never retrieve the imported federal passage.
    const parsed = documentManifestSchema.parse(validManifest());
    expect(parsed.documents[0].jurisdictionKey).toBe("US");
  });

  test("a non-calendar date quarantines as invalid-dates", () => {
    const manifest = validManifest();
    manifest.documents[0].publishedOn = "2026-02-30";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid-dates");
  });

  test("missing sourceCheckedAt quarantines as missing-check-date", () => {
    const manifest = validManifest() as unknown as Record<string, unknown>;
    const docs = manifest.documents as Record<string, unknown>[];
    delete docs[0].sourceCheckedAt;
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("missing-check-date");
  });

  test("unknown authority kind quarantines as invalid-authority", () => {
    const manifest = validManifest() as unknown as Record<string, unknown>;
    const docs = manifest.documents as Record<string, unknown>[];
    docs[0].authorityKind = "secret-law";
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid-authority");
  });

  test("oversized body quarantines as size-limit", () => {
    const manifest = validManifest();
    manifest.documents[0].passages[0].bodyText = "x".repeat(DOCUMENT_IMPORT_MAX_BODY_CHARS + 1);
    manifest.documents[0].passages[0].passageSha256 = passageHashForEntry(
      manifest.documents[0].passages[0],
    );
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("size-limit");
  });

  test("empty documents quarantines as empty-manifest", () => {
    const manifest = validManifest();
    manifest.documents = [];
    const result = validateDocumentManifest(manifest);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("empty-manifest");
  });
});

describe("planDocumentPublish (pure)", () => {
  test("fresh document inserts", () => {
    const plan = planDocumentPublish(validManifest(), []);
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
    expect(plan.insertCount).toBe(1);
    expect(plan.duplicateCount).toBe(0);
    expect(plan.supersessions).toEqual([]);
  });

  test("same revision + same digest is a duplicate no-op", () => {
    const manifest = validManifest();
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: manifestDigest(documentManifestSchema.parse(manifest)),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing);
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "duplicate" }]);
    expect(plan.duplicateCount).toBe(1);
    expect(plan.insertCount).toBe(0);
  });

  test("same revision id with a different digest is a revision conflict", () => {
    const manifest = validManifest();
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "f".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    expect(() => planDocumentPublish(manifest, existing)).toThrow(DocumentImportError);
    try {
      planDocumentPublish(manifest, existing);
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-conflict");
    }
  });

  test("newer revision supersedes the current one", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2024-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing);
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
    expect(plan.supersessions).toEqual([
      { documentId: DOC_ID, supersedesRevisionId: REV_ID, newRevisionId: REV_ID_2 },
    ]);
    expect(plan.insertCount).toBe(1);
  });

  test("older revision than the current one fails revision-order", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2019-01-01";
    manifest.documents[0].effectiveFrom = "2019-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    expect(() => planDocumentPublish(manifest, existing)).toThrow(DocumentImportError);
    try {
      planDocumentPublish(manifest, existing);
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("an older revision cannot become current after the newer revision is withdrawn", () => {
    // Publish R0 and R1, withdraw R1, then publish an older-dated
    // R2: with no current row left the planner used to take the
    // insert branch without comparing dates, so a 2019 revision
    // could become current while a 2024 revision stays retained.
    // The incoming revision is now ordered against the newest dated
    // revision still in the database, whatever its state.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2019-01-01";
    manifest.documents[0].effectiveFrom = "2019-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "superseded",
        orderDate: "2020-01-01",
      },
      {
        documentId: DOC_ID,
        revisionId: "77777777-7777-4777-8777-777777777777",
        manifestSha256: "b".repeat(64),
        publicationState: "withdrawn",
        orderDate: "2024-01-01",
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("a newer revision inserts after the current revision is withdrawn", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2025-01-01";
    manifest.documents[0].effectiveFrom = "2025-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "superseded",
        orderDate: "2020-01-01",
      },
      {
        documentId: DOC_ID,
        revisionId: "77777777-7777-4777-8777-777777777777",
        manifestSha256: "b".repeat(64),
        publicationState: "withdrawn",
        orderDate: "2024-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
  });

  test("a later-published revision overlapping a retained revision fails revision-order after withdrawal", () => {
    // CodeRabbit round 5: R0 effective 2020–2024 is superseded by
    // R1 effective 2025, then R1 is withdrawn. R0 stays searchable
    // through Dec 31 2024, so an incoming revision published in
    // 2026 but effective from Jan 1 2024 would make historical
    // search admit both R0 and the new revision for a 2024 date.
    // The publication-date order check passes (2026 is newer than
    // 2025), so the insert branch must check the effective
    // interval against retained searchable revisions. The withdrawn
    // R1 row carries an overlapping interval too — it must not be
    // the reason for the rejection, so the message names R0.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "superseded",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2024-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
      {
        documentId: DOC_ID,
        revisionId: "77777777-7777-4777-8777-777777777777",
        manifestSha256: "b".repeat(64),
        publicationState: "withdrawn",
        orderDate: "2025-01-01",
        effectiveFrom: "2025-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError,
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
      expect((error as Error).message).toContain(`retained revision ${REV_ID}`);
    }
  });

  test("a non-overlapping revision inserts after withdrawal even with a retained interval", () => {
    // Same retained history as the overlapping case, but the
    // incoming revision starts Jan 1 2025, after R0's interval
    // ends Dec 31 2024 — no overlap, so it inserts. The withdrawn
    // R1 interval overlaps the incoming one, but withdrawn rows
    // are never searchable and must not block the insert.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-01-01";
    manifest.documents[0].effectiveFrom = "2025-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "superseded",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2024-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
      {
        documentId: DOC_ID,
        revisionId: "77777777-7777-4777-8777-777777777777",
        manifestSha256: "b".repeat(64),
        publicationState: "withdrawn",
        orderDate: "2025-01-01",
        effectiveFrom: "2025-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
  });

  test("an overlapping revision for a different scope inserts after withdrawal", () => {
    // Same retained history, but the incoming revision is for a
    // different jurisdiction — a distinct concurrent scope whose
    // interval may overlap the retained one.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    manifest.documents[0].jurisdictionKey = "US-IN";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "superseded",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2024-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
      {
        documentId: DOC_ID,
        revisionId: "77777777-7777-4777-8777-777777777777",
        manifestSha256: "b".repeat(64),
        publicationState: "withdrawn",
        orderDate: "2025-01-01",
        effectiveFrom: "2025-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
  });

  test("a replacement whose effective interval already ended fails revision-order", () => {
    // On Dec 6 2026 a replacement effective Nov 1–30 passes the
    // order check but would supersede the applicable revision for
    // a dead interval: default search would then exclude both.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-11-01";
    manifest.documents[0].effectiveFrom = "2026-11-01";
    manifest.documents[0].effectiveTo = "2026-11-30";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("a replacement effective through today supersedes (end date is inclusive)", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].effectiveTo = "2026-12-06";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
  });

  test("a same-scope replacement overlapping the current interval fails revision-order", () => {
    // Current revision effective through Dec 31 2028; a
    // replacement effective Dec 1 2026 overlaps it for the same
    // jurisdiction + applicability scope, so historical search
    // would admit both for Dec 6 2026.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2028-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("a same-scope replacement starting after the current interval ends supersedes", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2029-01-01";
    manifest.documents[0].effectiveFrom = "2029-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2028-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2029-01-01T12:00:00Z"));
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
  });

  test("an overlapping replacement for a different scope inserts without superseding", () => {
    // A different jurisdiction is a distinct concurrent scope
    // (design §2), so its interval may overlap the current one —
    // and the import must not change the other scope's current
    // revision: it inserts as a concurrent current revision under
    // the same documentId instead of superseding it.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].jurisdictionKey = "US-IN";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2028-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
    expect(plan.supersessions).toEqual([]);
    expect(plan.insertCount).toBe(1);
  });

  test("a state-scope revision under a federal document id leaves the federal revision current", () => {
    // The finding's case: a state-scope revision shares the
    // federal documentId, so the planner must not record a
    // supersession of the federal revision — default search keeps
    // returning it alongside the new state revision.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].jurisdictionKey = "US-IN";
    manifest.documents[0].applicabilityTags = ["construction"];
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
    expect(plan.supersessions).toEqual([]);
  });

  test("an older-dated revision of a different scope inserts (ordering is within a scope)", () => {
    // A 2019 state-scope edition is new to its own scope; the
    // federal 2020 revision is a concurrent timeline, not this
    // scope's history, so it never orders against the incoming one.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2019-06-01";
    manifest.documents[0].effectiveFrom = "2019-06-01";
    manifest.documents[0].jurisdictionKey = "US-IN";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2028-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
    expect(plan.supersessions).toEqual([]);
  });

  test("duplicate tags do not make a different scope", () => {
    // ["construction"] and ["Construction", "construction"] are
    // the same scope — a duplicate tag is not a second tag — so a
    // same-scope replacement overlapping the current interval fails
    // revision-order instead of superseding.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].applicabilityTags = ["Construction", "construction"];
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2028-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("equal-length tag lists can still be different scopes", () => {
    // ["construction", "maintenance"] and ["Construction",
    // "construction"] have equal lengths, but the sets differ — a
    // length check plus a one-way membership check would call them
    // the same scope and wrongly block the second. The different
    // scope inserts without superseding.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].applicabilityTags = ["Construction", "construction"];
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: "2028-12-31",
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction", "maintenance"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "insert" }]);
    expect(plan.supersessions).toEqual([]);
  });

  test("an overlapping replacement supersedes an open-ended current revision", () => {
    // An open-ended current revision has no known end to overlap
    // against: supersession is the normal path, and the
    // replacement takes over from its effective date.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2020-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
  });

  test("a replacement starting on the predecessor's effective date fails revision-order", () => {
    // A 2025 revision correcting a 2020 publication while keeping
    // the same effective start (Jan 1, 2024): the supersession
    // cutoff would be Dec 31, 2023 — before the predecessor's
    // start — and the UPDATE would write an inverted interval the
    // database CHECK rejects, rolling the whole batch back. The
    // planner rejects the transition instead, at plan time.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2025-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2024-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError,
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
      expect((error as Error).message).toContain("starts on or before");
    }
  });

  test("a replacement starting before the predecessor's effective date fails revision-order", () => {
    // Same inverted-interval failure: a replacement effective
    // Jun 1, 2023 over an open-ended predecessor effective
    // Jan 1, 2024 would cut the predecessor off at May 31, 2023.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2025-01-01";
    manifest.documents[0].effectiveFrom = "2023-06-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2024-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError,
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("a replacement with no effective date published on the predecessor's date fails revision-order", () => {
    // The replacement start falls back to publishedOn (the same
    // definition `supersessionCutoffDate` uses): a correction
    // published on the predecessor's effective date, with no
    // effective date of its own, inverts the same way.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2024-01-01";
    manifest.documents[0].effectiveFrom = null;
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2024-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError,
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("a replacement starting the day after the predecessor's effective date supersedes", () => {
    // The ordinary cutoff still applies when the replacement
    // starts later: the predecessor keeps exactly one effective
    // day (Jan 1, 2024) and the cutoff is that day.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2025-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-02";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
        effectiveFrom: "2024-01-01",
        effectiveTo: null,
        jurisdictionKey: "us-federal",
        applicabilityTags: ["construction"],
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
    expect(supersessionCutoffDate("2024-01-02", "2025-01-01")).toBe("2024-01-01");
  });

  test("a future-effective replacement does not supersede until it takes effect", () => {
    // Published Dec 1 2026 but effective Jan 1 2027: immediate
    // supersession would leave default search with neither edition
    // (the old one superseded, the new one future-effective) until
    // Jan 1. The replacement is rejected until its effective date.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2027-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    expect(() => planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"))).toThrow(
      DocumentImportError
    );
    try {
      planDocumentPublish(manifest, existing, new Date("2026-12-06T12:00:00Z"));
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
    }
  });

  test("a replacement supersedes on its effective date", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2027-01-01";
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing, new Date("2027-01-01T12:00:00Z"));
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
  });

  test("two current revisions in the database fail revision-conflict", () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
      {
        documentId: DOC_ID,
        revisionId: "77777777-7777-4777-8777-777777777777",
        manifestSha256: "b".repeat(64),
        publicationState: "current",
        orderDate: "2021-01-01",
      },
    ];
    expect(() => planDocumentPublish(manifest, existing)).toThrow(DocumentImportError);
  });

  test("counts one current revision once when its passages are separate rows", () => {
    // The DB query returns one row per passage: a published
    // two-passage revision arrives as two rows with the same
    // revision id. A newer revision must supersede it, not fail
    // revision-conflict on a phantom second current revision.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2024-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    const digest = manifestDigest(validManifest());
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: digest,
        publicationState: "current",
        orderDate: "2020-01-01",
      },
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: digest,
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing);
    expect(plan.actions).toEqual([
      { documentId: DOC_ID, action: "supersede", supersedesRevisionId: REV_ID },
    ]);
    expect(plan.supersessions).toHaveLength(1);
  });

  test("uppercase UUIDs normalize to lowercase so supersession finds the current revision", () => {
    // The manifest schema accepts any-case UUIDs; the database
    // returns lowercase. Without normalization the planner compares
    // an uppercase manifest id with the lowercase row key, finds no
    // existing revision, and inserts a second current revision.
    // (The ids below carry hex letters — the digit-only fixture ids
    // are unchanged by case folding and would make this vacuous.)
    const upperDocId = "ABCDEFAB-ABCD-4ABC-8ABC-ABCDEFABCDEF";
    const upperRevId = "FEDCBAFE-DCBA-4DCB-8DCB-FEDCBAFEDCBA";
    const raw = validManifest();
    raw.documents[0].documentId = upperDocId;
    raw.documents[0].revisionId = upperRevId;
    raw.documents[0].publishedOn = "2024-01-01";
    raw.documents[0].effectiveFrom = "2024-01-01";
    raw.documents[0].passages[0].passageId = "ABCDEFAB-1111-4111-8111-111111111111";
    raw.documents[0].passages[1].passageId = "ABCDEFAB-2222-4222-8222-222222222222";
    const manifest = documentManifestSchema.parse(raw);
    expect(manifest.documents[0].documentId).toBe(upperDocId.toLowerCase());
    expect(manifest.documents[0].revisionId).toBe(upperRevId.toLowerCase());
    expect(manifest.documents[0].passages[0]?.passageId).toBe("abcdefab-1111-4111-8111-111111111111");
    expect(manifest.documents[0].passages[1]?.passageId).toBe("abcdefab-2222-4222-8222-222222222222");
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: upperDocId.toLowerCase(),
        revisionId: REV_ID,
        manifestSha256: "a".repeat(64),
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing);
    expect(plan.actions).toEqual([
      { documentId: upperDocId.toLowerCase(), action: "supersede", supersedesRevisionId: REV_ID },
    ]);
  });

  test("duplicate publish with multi-passage rows is a duplicate no-op", () => {
    const manifest = validManifest();
    const digest = manifestDigest(documentManifestSchema.parse(manifest));
    const existing: ExistingDocumentRevision[] = [
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: digest,
        publicationState: "current",
        orderDate: "2020-01-01",
      },
      {
        documentId: DOC_ID,
        revisionId: REV_ID,
        manifestSha256: digest,
        publicationState: "current",
        orderDate: "2020-01-01",
      },
    ];
    const plan = planDocumentPublish(manifest, existing);
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "duplicate" }]);
    expect(plan.duplicateCount).toBe(1);
    expect(plan.insertCount).toBe(0);
  });

  test("same revision, identical content, newer check date re-verifies in place", () => {
    // A verify-only re-check manifest: same revision/passage ids,
    // byte-identical content, only sourceCheckedAt (and manifest
    // approval metadata, hence the digest) advanced. Minting a new
    // revision would collide on passage ids and revision order.
    const stored = validManifest();
    const recheck = validManifest();
    recheck.collectionKey = "osha-1926-recheck";
    recheck.approvalRef = "verify-only-recheck";
    recheck.documents[0].sourceCheckedAt = "2026-12-20T10:00:00.000Z";
    const plan = planDocumentPublish(recheck, storedRowsFor(stored));
    expect(plan.actions).toEqual([
      {
        documentId: DOC_ID,
        action: "reverify",
        revisionId: REV_ID,
        previousSourceCheckedAt: "2026-12-01T10:00:00.000Z",
        sourceCheckedAt: "2026-12-20T10:00:00.000Z",
      },
    ]);
    expect(plan.reverifiedCount).toBe(1);
    expect(plan.insertCount).toBe(0);
    expect(plan.duplicateCount).toBe(0);
  });

  test("same revision, identical content, same check date is a duplicate no-op", () => {
    const stored = validManifest();
    const recheck = validManifest();
    recheck.approvalRef = "verify-only-recheck";
    const plan = planDocumentPublish(recheck, storedRowsFor(stored));
    expect(plan.actions).toEqual([{ documentId: DOC_ID, action: "duplicate" }]);
    expect(plan.reverifiedCount).toBe(0);
  });

  test("re-verification never moves the check date backwards", () => {
    const stored = validManifest();
    const recheck = validManifest();
    recheck.documents[0].sourceCheckedAt = "2026-11-01T10:00:00.000Z";
    expect(() => planDocumentPublish(recheck, storedRowsFor(stored))).toThrow(DocumentImportError);
  });

  test("same revision with changed content is still a revision conflict", () => {
    const stored = validManifest();
    const changed = validManifest();
    changed.documents[0].title = "OSHA 1926.451 — retitled";
    changed.documents[0].sourceCheckedAt = "2026-12-20T10:00:00.000Z";
    expect(() => planDocumentPublish(changed, storedRowsFor(stored))).toThrow(DocumentImportError);
    const retagged = validManifest();
    retagged.documents[0].applicabilityTags = ["construction", "extra-scope"];
    retagged.documents[0].sourceCheckedAt = "2026-12-20T10:00:00.000Z";
    expect(() => planDocumentPublish(retagged, storedRowsFor(stored))).toThrow(DocumentImportError);
  });

  test("re-verification does not freshen a withdrawn revision", () => {
    const stored = validManifest();
    const recheck = validManifest();
    recheck.documents[0].sourceCheckedAt = "2026-12-20T10:00:00.000Z";
    expect(() =>
      planDocumentPublish(recheck, storedRowsFor(stored, { publicationState: "withdrawn" })),
    ).toThrow(DocumentImportError);
  });
});

/** Recording fake client: answers the publish path's raw SQL against in-memory rows. */
function fakeClient(
  existingRows: Record<string, unknown>[] = [],
  options: { expiredAtCommit?: string[] } = {},
): {
  client: DocumentImportClient;
  calls: string[];
  queryValues: unknown[][];
  executeCalls: string[];
  transactionOptions: unknown;
  inserts: number;
  updates: number;
} {
  const calls: string[] = [];
  const queryValues: unknown[][] = [];
  const executeCalls: string[] = [];
  let inserts = 0;
  let updates = 0;
  let transactionOptions: unknown;
  const handleSql = (sql: string): unknown => {
    if (sql.includes("set_config")) return [];
    if (sql.includes("pg_advisory_xact_lock")) return [];
    if (sql.includes("clock_timestamp")) {
      // The commit-time expiry re-check: the database clock has
      // passed the listed replacements' effective dates by commit.
      return (options.expiredAtCommit ?? []).map((id) => ({ document_id: id }));
    }
    if (sql.includes("insert into knowledge_document_passage")) {
      inserts += 1;
      return [];
    }
    if (sql.includes("update knowledge_document_passage")) {
      updates += 1;
      return [{ passage_id: PASSAGE_ID_1 }];
    }
    if (sql.includes("from knowledge_document_passage")) return existingRows;
    return [];
  };
  const client: DocumentImportClient = {
    async $transaction<T>(
      fn: (tx: {
        $queryRaw: (q: { sql: string; values?: unknown[] }) => Promise<unknown>;
        $executeRaw: (q: { sql: string }) => Promise<unknown>;
      }) => Promise<T>,
      options?: { timeout?: number },
    ): Promise<T> {
      transactionOptions = options;
      const tx = {
        async $queryRaw(query: { sql: string; values?: unknown[] }): Promise<unknown> {
          calls.push(query.sql);
          queryValues.push(query.values ?? []);
          return handleSql(query.sql);
        },
        async $executeRaw(query: { sql: string }): Promise<unknown> {
          executeCalls.push(query.sql);
          return handleSql(query.sql);
        },
      };
      return fn(tx as never);
    },
  };
  return {
    client,
    calls,
    queryValues,
    executeCalls,
    get transactionOptions() {
      return transactionOptions;
    },
    get inserts() {
      return inserts;
    },
    get updates() {
      return updates;
    },
  };
}

describe("publishDocumentManifest (recording fake)", () => {
  test("fresh publish sets the flag, locks, and inserts every passage", async () => {
    const fake = fakeClient();
    const manifest = validManifest();
    const result = await publishDocumentManifest(fake.client, manifest, { batchId: "batch-1" });
    expect(result.digest).toBe(manifestDigest(documentManifestSchema.parse(manifest)));
    expect(result.batchId).toBe("batch-1");
    expect(result.insertedDocuments).toBe(1);
    expect(result.insertedPassages).toBe(2);
    expect(result.supersededDocuments).toBe(0);
    expect(result.duplicateDocuments).toBe(0);
    expect(fake.inserts).toBe(1);
    expect(fake.updates).toBe(0);
    expect(fake.calls[0]).toContain("set_config");
    // pg_advisory_xact_lock returns void: the lock goes through
    // $executeRaw, never $queryRaw (Prisma rejects a void column
    // through the query path).
    expect(fake.executeCalls.some((c) => c.includes("pg_advisory_xact_lock"))).toBe(true);
    expect(fake.calls.some((c) => c.includes("pg_advisory_xact_lock"))).toBe(false);
  });

  test("duplicate publish writes nothing", async () => {
    const manifest = validManifest();
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: manifestDigest(documentManifestSchema.parse(manifest)),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
      },
    ]);
    const result = await publishDocumentManifest(fake.client, manifest, { batchId: "batch-2" });
    expect(result.insertedDocuments).toBe(0);
    expect(result.insertedPassages).toBe(0);
    expect(result.duplicateDocuments).toBe(1);
    expect(fake.inserts).toBe(0);
    expect(fake.updates).toBe(0);
  });

  test("verify-only re-check updates the stored revision in place, inserting nothing", async () => {
    const stored = documentManifestSchema.parse(validManifest());
    const doc = stored.documents[0];
    const fake = fakeClient(
      doc.passages.map((passage) => ({
        document_id: doc.documentId,
        revision_id: doc.revisionId,
        manifest_sha256: manifestDigest(stored),
        publication_state: "current",
        published_on: doc.publishedOn,
        effective_from: doc.effectiveFrom,
        effective_to: doc.effectiveTo,
        jurisdiction_key: doc.jurisdictionKey,
        applicability_tags: doc.applicabilityTags,
        source_checked_at: doc.sourceCheckedAt,
        publisher_source_key: stored.publisherSourceKey,
        publisher: stored.publisher,
        title: doc.title,
        canonical_url: doc.canonicalUrl,
        authority_kind: doc.authorityKind,
        language: doc.language,
        trade_tags: doc.tradeTags,
        product_keys: doc.productKeys,
        edition: doc.edition,
        document_sha256: doc.documentSha256,
        passage_id: passage.passageId,
        passage_ordinal: passage.passageOrdinal,
        source_locator: passage.sourceLocator,
        passage_sha256: passage.passageSha256,
      })),
    );
    const recheck = validManifest();
    recheck.collectionKey = "osha-1926-recheck";
    recheck.approvalRef = "verify-only-recheck";
    recheck.documents[0].sourceCheckedAt = "2026-12-20T10:00:00.000Z";
    const result = await publishDocumentManifest(fake.client, recheck, { batchId: "batch-recheck" });
    expect(result.reverifiedDocuments).toBe(1);
    expect(result.insertedDocuments).toBe(0);
    expect(result.insertedPassages).toBe(0);
    expect(result.duplicateDocuments).toBe(0);
    expect(fake.inserts).toBe(0);
    expect(fake.updates).toBe(1);
    expect(
      fake.calls.some((c) => c.includes("source_checked_at =") && c.includes("manifest_sha256 =")),
    ).toBe(true);
  });

  test("newer revision supersedes the current one before inserting", async () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2024-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
      },
    ]);
    const result = await publishDocumentManifest(fake.client, manifest, { batchId: "batch-3" });
    expect(result.supersededDocuments).toBe(1);
    expect(result.insertedDocuments).toBe(1);
    expect(fake.updates).toBe(1);
    expect(fake.inserts).toBe(1);
  });

  test("a future-effective replacement is rejected before any write", async () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2027-01-01";
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
      },
    ]);
    await expect(
      publishDocumentManifest(fake.client, manifest, {
        batchId: "batch-future",
        now: new Date("2026-12-06T12:00:00Z"),
      })
    ).rejects.toThrow(DocumentImportError);
    expect(fake.inserts).toBe(0);
    expect(fake.updates).toBe(0);
  });

  test("newer revision supersedes a multi-passage current revision (one row per passage)", async () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2024-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    // The existing-revision query returns one row per passage, so
    // the current revision arrives as two rows with the same
    // revision id — that must not read as two current revisions.
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
      },
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
      },
    ]);
    const result = await publishDocumentManifest(fake.client, manifest, { batchId: "batch-4" });
    expect(result.supersededDocuments).toBe(1);
    expect(result.insertedDocuments).toBe(1);
    expect(fake.updates).toBe(1);
    expect(fake.inserts).toBe(1);
  });

  test("a different-scope revision under the same document id runs no supersession update", async () => {
    // The federal current revision stays in default search: the
    // publish inserts the state-scope revision and never touches
    // the federal row's publication state.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].jurisdictionKey = "US-IN";
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
        effective_to: "2028-12-31",
        jurisdiction_key: "us-federal",
        applicability_tags: ["construction"],
      },
    ]);
    const result = await publishDocumentManifest(fake.client, manifest, {
      batchId: "batch-scope",
      now: new Date("2026-12-06T12:00:00Z"),
    });
    expect(result.supersededDocuments).toBe(0);
    expect(result.insertedDocuments).toBe(1);
    expect(result.insertedPassages).toBe(2);
    expect(fake.updates).toBe(0);
    expect(fake.inserts).toBe(1);
  });

  test("a replacement that expires while the publish runs is rejected at commit", async () => {
    // Planned on its last effective day (Dec 6), the replacement
    // passes the planning-time check — then the database clock
    // passes its effective date before commit, so the re-check
    // throws inside the transaction callback and Prisma rolls the
    // supersession and the inserts back as one unit.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].effectiveTo = "2026-12-06";
    const fake = fakeClient(
      [
        {
          document_id: DOC_ID,
          revision_id: REV_ID,
          manifest_sha256: "a".repeat(64),
          publication_state: "current",
          published_on: "2020-01-01",
          effective_from: "2020-01-01",
        },
      ],
      { expiredAtCommit: [DOC_ID] },
    );
    await expect(
      publishDocumentManifest(fake.client, manifest, {
        batchId: "batch-expiry",
        now: new Date("2026-12-06T12:00:00Z"),
      }),
    ).rejects.toThrow(DocumentImportError);
    try {
      await publishDocumentManifest(fake.client, manifest, {
        batchId: "batch-expiry-retry",
        now: new Date("2026-12-06T12:00:00Z"),
      });
    } catch (error) {
      expect((error as DocumentImportError).reason).toBe("revision-order");
      expect((error as Error).message).toContain("expired before the publish committed");
    }
  });

  test("a replacement effective through today commits when the re-check finds nothing expired", async () => {
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    manifest.documents[0].effectiveTo = "2026-12-06";
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
      },
    ]);
    const result = await publishDocumentManifest(fake.client, manifest, {
      batchId: "batch-expiry-ok",
      now: new Date("2026-12-06T12:00:00Z"),
    });
    expect(result.supersededDocuments).toBe(1);
    expect(result.insertedDocuments).toBe(1);
    // The re-check ran as the last statement, against the database
    // clock — not the planning clock.
    expect(fake.calls.some((c) => c.includes("clock_timestamp()"))).toBe(true);
  });

  test("superseding an open-ended revision bounds it at the replacement's effective date", async () => {
    // The supersession update cuts the old row's open end off at
    // the day before the replacement takes effect, so historical
    // search after that date admits only the replacement.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2026-12-01";
    manifest.documents[0].effectiveFrom = "2026-12-01";
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2020-01-01",
        effective_to: null,
        jurisdiction_key: "us-federal",
        applicability_tags: ["construction"],
      },
    ]);
    const result = await publishDocumentManifest(fake.client, manifest, { batchId: "batch-cutoff" });
    expect(result.supersededDocuments).toBe(1);
    expect(result.insertedDocuments).toBe(1);
    expect(fake.updates).toBe(1);
    expect(
      fake.calls.some((c) => c.includes("effective_to = case when effective_to is null")),
    ).toBe(true);
    expect(fake.queryValues.flat()).toContain("2026-11-30");
  });

  test("a same-start replacement is rejected before any write", async () => {
    // The inverted interval would only surface as a database
    // CHECK failure inside the transaction, rolling the whole
    // batch back — the planner rejects it first, so no UPDATE or
    // insert reaches the database.
    const manifest = validManifest();
    manifest.documents[0].revisionId = REV_ID_2;
    manifest.documents[0].publishedOn = "2025-01-01";
    manifest.documents[0].effectiveFrom = "2024-01-01";
    const fake = fakeClient([
      {
        document_id: DOC_ID,
        revision_id: REV_ID,
        manifest_sha256: "a".repeat(64),
        publication_state: "current",
        published_on: "2020-01-01",
        effective_from: "2024-01-01",
        effective_to: null,
        jurisdiction_key: "us-federal",
        applicability_tags: ["construction"],
      },
    ]);
    await expect(
      publishDocumentManifest(fake.client, manifest, {
        batchId: "batch-same-start",
        now: new Date("2026-12-06T12:00:00Z"),
      }),
    ).rejects.toThrow(DocumentImportError);
    expect(fake.inserts).toBe(0);
    expect(fake.updates).toBe(0);
  });

  test("publish passes a transaction timeout that covers the manifest", async () => {
    const fake = fakeClient();
    const manifest = validManifest();
    await publishDocumentManifest(fake.client, manifest, { batchId: "batch-5" });
    const options = fake.transactionOptions as { timeout?: number } | undefined;
    expect(options?.timeout).toBe(documentPublishTimeoutMs(2));
    expect(options?.timeout).toBeGreaterThan(5_000);
  });

  test("invalid manifest never reaches the transaction", async () => {
    const manifest = validManifest();
    manifest.documents[0].passages[0].passageSha256 = "0".repeat(64);
    const fake = fakeClient();
    await expect(publishDocumentManifest(fake.client, manifest)).rejects.toThrow(DocumentImportError);
    expect(fake.calls).toEqual([]);
  });
});

describe("supersessionCutoffDate", () => {
  test("is the day before the replacement takes effect", () => {
    expect(supersessionCutoffDate("2026-12-01", "2026-12-01")).toBe("2026-11-30");
    expect(supersessionCutoffDate("2027-01-01", null)).toBe("2026-12-31");
    expect(supersessionCutoffDate("2026-03-01", null)).toBe("2026-02-28");
  });

  test("falls back to the publication date when the effective date is open", () => {
    expect(supersessionCutoffDate(null, "2026-12-01")).toBe("2026-11-30");
  });

  test("is null when the replacement has no known start", () => {
    expect(supersessionCutoffDate(null, null)).toBeNull();
  });
});

describe("documentPublishTimeoutMs", () => {
  test("covers the largest manifest the validator accepts", () => {
    // Batched multi-row inserts (100 passages/statement) over the
    // session pooler; the 459-passage DOE acceptance batch expired
    // the old 15 s + 5 ms/passage budget live on 2026-12-23.
    expect(documentPublishTimeoutMs(459)).toBe(105_900);
    expect(documentPublishTimeoutMs(50_000)).toBe(900_000);
  });

  test("grows with the manifest and never drops below the base", () => {
    expect(documentPublishTimeoutMs(0)).toBe(60_000);
    expect(documentPublishTimeoutMs(2)).toBe(60_200);
    expect(documentPublishTimeoutMs(100)).toBeGreaterThan(documentPublishTimeoutMs(2));
    expect(documentPublishTimeoutMs(1_000_000)).toBe(900_000);
  });
});

describe("withdrawDocumentRevision (recording fake)", () => {
  test("withdraws the named revision under the ingestion flag", async () => {
    const fake = fakeClient();
    const result = await withdrawDocumentRevision(fake.client, {
      documentId: DOC_ID,
      revisionId: REV_ID,
    });
    expect(result.withdrawnPassages).toBe(1);
    expect(fake.calls[0]).toContain("set_config");
    expect(fake.calls.some((c) => c.includes("publication_state = 'withdrawn'"))).toBe(true);
  });

  test("withdraws with uppercase ids by normalizing before the lock", async () => {
    // The advisory lock hashes the raw id string, so an uppercase
    // withdraw would take a different lock from the lowercase
    // publish of the same document — and its SQL predicates would
    // miss the lowercase rows. Normalization makes one identity.
    const fake = fakeClient();
    const result = await withdrawDocumentRevision(fake.client, {
      documentId: "ABCDEFAB-ABCD-4ABC-8ABC-ABCDEFABCDEF",
      revisionId: "FEDCBAFE-DCBA-4DCB-8DCB-FEDCBAFEDCBA",
    });
    expect(result.documentId).toBe("abcdefab-abcd-4abc-8abc-abcdefabcdef");
    expect(result.revisionId).toBe("fedcbafe-dcba-4dcb-8dcb-fedcbafedcba");
    expect(result.withdrawnPassages).toBe(1);
  });

  test("rejects a non-UUID document id without touching the database", async () => {
    const fake = fakeClient();
    await expect(
      withdrawDocumentRevision(fake.client, { documentId: "not-a-uuid", revisionId: REV_ID }),
    ).rejects.toThrow(DocumentImportError);
    expect(fake.calls).toEqual([]);
  });
});

describe("indiana-recollect manifests over the committed Indiana corpus", () => {
  // CodeRabbit round on PR #1843: the verify-only manifests must be
  // publishable over a database that already holds the 2026-12-03
  // Indiana corpus, the plumbing replacements must supersede (not
  // insert concurrent current revisions), and no 17-1.9 document
  // may carry an advanced check date without a re-check basis.
  const manifestsRoot = path.resolve(__dirname, "../../knowledge-manifests");
  const readManifest = (rel: string): DocumentManifest =>
    documentManifestSchema.parse(
      JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(manifestsRoot, rel))).toString("utf8")),
    );
  const now = new Date("2027-01-03T00:00:00Z");

  test("plumbing supersedes and verify-only re-verifies, with pinned digests", () => {
    const existing: ExistingDocumentRevision[] = [];
    const originalTags = new Map<string, readonly string[]>();
    for (const file of fs.readdirSync(path.join(manifestsRoot, "indiana")).sort()) {
      if (!file.endsWith(".json.gz")) continue;
      const manifest = readManifest(path.join("indiana", file));
      existing.push(...storedRowsFor(manifest));
      for (const doc of manifest.documents) originalTags.set(doc.documentId, doc.applicabilityTags);
    }
    const pins = JSON.parse(
      fs.readFileSync(path.join(manifestsRoot, "indiana-recollect/digests.json"), "utf8"),
    ) as { file: string; digest: string; documents: number; passages: number }[];
    expect(pins).toHaveLength(6);
    let reverified = 0;
    for (const pin of pins) {
      const manifest = readManifest(path.join("indiana-recollect", `${pin.file}.gz`));
      expect(manifestDigest(manifest)).toBe(pin.digest);
      expect(manifest.documents).toHaveLength(pin.documents);
      expect(manifest.documents.reduce((n, d) => n + d.passages.length, 0)).toBe(pin.passages);
      expect(validateDocumentManifest(manifest, now).ok).toBe(true);
      expect(manifest.documents.some((d) => d.title.startsWith("675 IAC 17-1.9-"))).toBe(false);
      const plan = planDocumentPublish(manifest, existing, now);
      if (pin.file.includes("plumbing")) {
        expect(plan.actions.map((a) => a.action)).toEqual(["supersede", "supersede"]);
        for (const doc of manifest.documents) {
          expect([...doc.applicabilityTags].sort()).toEqual(
            [...(originalTags.get(doc.documentId) ?? [])].sort(),
          );
        }
      } else {
        expect(plan.insertCount).toBe(0);
        expect(plan.reverifiedCount).toBe(manifest.documents.length);
        reverified += plan.reverifiedCount;
      }
    }
    expect(reverified).toBe(381);
  });
});
