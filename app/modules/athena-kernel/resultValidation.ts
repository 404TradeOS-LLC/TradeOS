// AIE-020 — Structured response contracts (C013, docs/athena/contracts/README.md).
//
// Runtime validator for AthenaClaim / EvidenceSource — the provider-independent
// evidence-claim contract (design: docs/athena/roadmap/aie-003-evidence-contracts-design.md
// §3). The shapes have existed as types since AIE-003 Slice 1
// (app/modules/athena-kernel/types.ts) and ride on every kernel result as
// `claims: AthenaClaim[]`, but no runtime validator ever checked them, unlike
// every other Athena contract (C003 resultEnvelope, C004 planner
// resultValidation, C007 permissions, C010 context-engine, C011 telemetry).
// The kernel validates the attached claim set against these functions before
// it reaches the client (service.ts), so a malformed claim fails closed
// there instead of being serialized. Mirrors the "reject undocumented key"
// posture of athena-planner/resultValidation.ts: an undocumented field on a
// wire shape is an error, not a silent passthrough.
//
// Pure shape validation only: it says nothing about the truth of the data
// (that is buildClaims + verifyDraftClaims), and it never calls a model or
// provider — the contract is provider-independent by construction.
import type { AthenaClaim, EvidenceSource } from "./types";

const EVIDENCE_REQUIRED_KEYS = ["kind", "providerId", "providerVersion", "sourceId", "fetchedAt", "provenanceStatus", "orgId"] as const;
const EVIDENCE_ALLOWED_KEYS = new Set<string>([
  ...EVIDENCE_REQUIRED_KEYS,
  "sourceVersion",
  "sourceHash",
  "ttlMs",
  "expiresAt",
  "asOfDate",
]);

const CLAIM_REQUIRED_KEYS = ["id", "kind", "subjectId", "field", "value", "evidence", "state", "derivedAt"] as const;
const CLAIM_ALLOWED_KEYS = new Set<string>([...CLAIM_REQUIRED_KEYS, "reason", "subjectAliases", "inputClaimIds", "supersededBy"]);

const VALID_EVIDENCE_KINDS = new Set(["org-record", "knowledge-reference", "reviewed-registry", "document", "org-memory", "user-supplied", "owner-stated", "derived"]);
const VALID_CLAIM_KINDS = new Set(["amount", "measurement", "date", "status", "fact"]);
const VALID_CLAIM_STATES = new Set(["verified", "unverified", "stale", "conflicting", "unknown"]);
const VALID_PROVENANCE_STATUSES = new Set(["documented", "unverified-legacy", "placeholder"]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

// ISO-8601 only: Date.parse alone accepts "Dec 2", which is not the
// contract's date form. Date-only (YYYY-MM-DD) is accepted alongside full
// datetimes — both are ISO, and `asOfDate` may arrive as either.
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function isIsoDateString(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE_PATTERN.test(value) && Number.isFinite(Date.parse(value));
}

export function assertValidEvidenceSource(value: unknown): asserts value is EvidenceSource {
  if (typeof value !== "object" || value === null) {
    throw new Error("EvidenceSource must be an object");
  }
  const candidate = value as Record<string, unknown>;

  for (const key of Object.keys(candidate)) {
    if (!EVIDENCE_ALLOWED_KEYS.has(key)) {
      throw new Error(`EvidenceSource has an undocumented key: ${key}`);
    }
  }
  for (const key of EVIDENCE_REQUIRED_KEYS) {
    if (!(key in candidate)) {
      throw new Error(`EvidenceSource is missing required key: ${key}`);
    }
  }

  if (!isNonEmptyString(candidate.kind) || !VALID_EVIDENCE_KINDS.has(candidate.kind)) {
    throw new Error(`EvidenceSource.kind is not a known evidence kind: ${String(candidate.kind)}`);
  }
  if (!isNonEmptyString(candidate.providerId)) {
    throw new Error("EvidenceSource.providerId must be a non-empty string");
  }
  if (!isNonEmptyString(candidate.providerVersion)) {
    throw new Error("EvidenceSource.providerVersion must be a non-empty string");
  }
  if (!isNonEmptyString(candidate.sourceId)) {
    throw new Error("EvidenceSource.sourceId must be a non-empty string");
  }
  if (!isIsoDateString(candidate.fetchedAt)) {
    throw new Error("EvidenceSource.fetchedAt must be an ISO date string");
  }
  if (candidate.sourceVersion !== undefined && !isNonEmptyString(candidate.sourceVersion)) {
    throw new Error("EvidenceSource.sourceVersion must be a non-empty string when present");
  }
  if (candidate.sourceHash !== undefined && !isNonEmptyString(candidate.sourceHash)) {
    throw new Error("EvidenceSource.sourceHash must be a non-empty string when present");
  }
  if (candidate.ttlMs !== undefined && (typeof candidate.ttlMs !== "number" || !Number.isFinite(candidate.ttlMs) || candidate.ttlMs < 0)) {
    throw new Error("EvidenceSource.ttlMs must be a non-negative number when present");
  }
  if (candidate.expiresAt !== undefined && !isIsoDateString(candidate.expiresAt)) {
    throw new Error("EvidenceSource.expiresAt must be an ISO date string when present");
  }
  if (candidate.asOfDate !== undefined && !isIsoDateString(candidate.asOfDate)) {
    throw new Error("EvidenceSource.asOfDate must be an ISO date string when present");
  }
  if (!isNonEmptyString(candidate.provenanceStatus) || !VALID_PROVENANCE_STATUSES.has(candidate.provenanceStatus)) {
    throw new Error(`EvidenceSource.provenanceStatus is not a known provenance status: ${String(candidate.provenanceStatus)}`);
  }
  if (!(candidate.orgId === null || isNonEmptyString(candidate.orgId))) {
    throw new Error("EvidenceSource.orgId must be a non-empty string or null");
  }
}

export function assertValidAthenaClaim(value: unknown): asserts value is AthenaClaim {
  if (typeof value !== "object" || value === null) {
    throw new Error("AthenaClaim must be an object");
  }
  const candidate = value as Record<string, unknown>;

  for (const key of Object.keys(candidate)) {
    if (!CLAIM_ALLOWED_KEYS.has(key)) {
      throw new Error(`AthenaClaim has an undocumented key: ${key}`);
    }
  }
  for (const key of CLAIM_REQUIRED_KEYS) {
    if (!(key in candidate)) {
      throw new Error(`AthenaClaim is missing required key: ${key}`);
    }
  }

  if (!isNonEmptyString(candidate.id)) {
    throw new Error("AthenaClaim.id must be a non-empty string");
  }
  if (!isNonEmptyString(candidate.kind) || !VALID_CLAIM_KINDS.has(candidate.kind)) {
    throw new Error(`AthenaClaim.kind is not a known claim kind: ${String(candidate.kind)}`);
  }
  if (!isNonEmptyString(candidate.subjectId)) {
    throw new Error("AthenaClaim.subjectId must be a non-empty string");
  }
  if (!isNonEmptyString(candidate.field)) {
    throw new Error("AthenaClaim.field must be a non-empty string");
  }
  if (!isNonEmptyString(candidate.value)) {
    throw new Error("AthenaClaim.value must be a non-empty string");
  }
  if (!Array.isArray(candidate.evidence) || candidate.evidence.length === 0) {
    throw new Error("AthenaClaim.evidence must be a non-empty array");
  }
  candidate.evidence.forEach((source, index) => {
    try {
      assertValidEvidenceSource(source);
    } catch (error) {
      throw new Error(`AthenaClaim.evidence[${index}] is invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  if (!isNonEmptyString(candidate.state) || !VALID_CLAIM_STATES.has(candidate.state)) {
    throw new Error(`AthenaClaim.state is not a known claim state: ${String(candidate.state)}`);
  }
  if (candidate.reason !== undefined && !isNonEmptyString(candidate.reason)) {
    throw new Error("AthenaClaim.reason must be a non-empty string when present");
  }
  if (!isIsoDateString(candidate.derivedAt)) {
    throw new Error("AthenaClaim.derivedAt must be an ISO date string");
  }
  if (
    candidate.subjectAliases !== undefined &&
    (!Array.isArray(candidate.subjectAliases) || candidate.subjectAliases.some((entry) => !isNonEmptyString(entry)))
  ) {
    throw new Error("AthenaClaim.subjectAliases must be an array of non-empty strings when present");
  }
  if (
    candidate.inputClaimIds !== undefined &&
    (!Array.isArray(candidate.inputClaimIds) || candidate.inputClaimIds.some((entry) => !isNonEmptyString(entry)))
  ) {
    throw new Error("AthenaClaim.inputClaimIds must be an array of non-empty strings when present");
  }
  if (candidate.supersededBy !== undefined && !isNonEmptyString(candidate.supersededBy)) {
    throw new Error("AthenaClaim.supersededBy must be a non-empty string when present");
  }
}
