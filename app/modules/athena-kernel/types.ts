import type { CanonicalRole } from "../../domain";
import type { CostDataProvenanceStatus } from "../costbook/provenance";

export const athenaKernelStates = [
  "created", "context_building", "routing", "planning", "policy_check", "awaiting_approval", "executing", "degraded", "needs_clarification", "partially_succeeded", "succeeded", "failed", "denied", "expired", "cancelled",
] as const;
export type AthenaKernelState = (typeof athenaKernelStates)[number];

export type AthenaRequestSource = "http" | "job" | "test";
export type AthenaInteractionChannel = "text" | "mobile" | "voice";
export type AthenaMobilePlatform = "ios" | "android" | "web";
export type AthenaViewportClass = "compact" | "regular";
export type AthenaConnectivityState = "online" | "degraded" | "offline";

export interface AthenaSelectedScope {
  customerId?: string;
  projectId?: string;
  jobId?: string;
  estimateId?: string;
  invoiceId?: string;
  page?: string;
}

export interface AthenaVoiceConfirmationProof {
  toolId: string;
  toolVersion: string;
  inputHash: string;
  confirmed: true;
}

export interface AthenaInteractionContext {
  channel: AthenaInteractionChannel;
  platform?: AthenaMobilePlatform;
  viewportClass?: AthenaViewportClass;
  connectivity?: AthenaConnectivityState;
  voiceConfirmation?: AthenaVoiceConfirmationProof;
}

export interface AthenaConversationHistoryTurn {
  role: "user" | "athena";
  text: string;
}

export interface AthenaKernelRequest {
  message: string;
  photo?: string;
  conversationId?: string;
  /**
   * Bounded prior turns from a durable conversation (dark transport slice).
   * Server-loaded only — never accepted from the client body. The router
   * and tool parsers still see `message` alone; history reaches only the
   * provider draft prompt as labelled prior conversation.
   */
  conversationHistory?: AthenaConversationHistoryTurn[];
  conversationHistoryTruncated?: boolean;
  selectedScope?: AthenaSelectedScope;
  requestSource: AthenaRequestSource;
  interaction?: AthenaInteractionContext;
}

export interface AthenaActorContext {
  userId: string;
  orgId: string;
  role: CanonicalRole;
  permissions: string[];
}

export interface AthenaExecutionContext {
  executionId: string;
  requestId: string;
  traceId: string;
  orgId: string;
  actor: { type: "user" | "system"; id: string };
  role: CanonicalRole;
  deadline: Date;
  signal: AbortSignal;
  featureFlags: string[];
}

export interface AthenaWarning { code: string; message: string; }
export interface AthenaFollowUp { kind: "question" | "action"; label: string; }
export interface AthenaTelemetryReference { traceId: string; executionId: string; }
export type AthenaErrorCategory = "validation" | "authorization" | "conflict" | "timeout" | "provider" | "service" | "unknown";

export interface AthenaToolError {
  code: string;
  category: AthenaErrorCategory;
  retryable: boolean;
  safeSummary: string;
  correlationId: string;
}

export interface AthenaVoiceConfirmationChallenge {
  toolId: string;
  toolVersion: string;
  inputHash: string;
  prompt: string;
}

/**
 * AIE-003 Slice 4 (AIE-005): one claim built from this provider's
 * section — the claim id + the state it was built with. Claim ids are
 * deterministic hashes and states are enums: no raw text, record ids,
 * or internal source ids ride here.
 */
export interface AthenaContextUsedClaim {
  claimId: string;
  state: ClaimState;
}

export interface AthenaContextUsedEntry {
  providerId: string;
  label: string;
  itemCount: number;
  modelInput?: "withheld-budget";
  /**
   * AIE-003 Slice 4 (AIE-005): the claims built from this provider's
   * section — claim id + assembly state per claim. Provider-section
   * counts stay for compatibility; the field is optional so entries
   * built before claims exist (assembler output, sections that yield
   * no claims) keep their existing shape. States are assembly-time;
   * the response-time effective states live in the Truth Protocol
   * ledger (truthprotocol.ts), not in this summary.
   */
  claims?: AthenaContextUsedClaim[];
}

// AIE-003 Slice 1 — evidence contracts (design spike
// docs/athena/roadmap/aie-003-evidence-contracts-design.md §3). Additive
// types only: no existing type changes. A claim is a single assertable fact
// in a draft answer, constructed by the backend from admitted evidence —
// never extracted from free model text after the fact. Claims are computed
// and attached in Slice 1; they are not yet rendered or enforced (Slices
// 2–3). Founder decisions D1 (price-staleness threshold) and D2 (whether
// unverified claims may be shown) are NOT decided here: until they are
// set, the contract uses only the mechanical caps in claims.ts.
export type ClaimKind = "amount" | "measurement" | "date" | "status" | "fact";

export type EvidenceKind =
  | "org-record"           // contractor's own org-scoped row (Costbook, estimate, customer, job)
  | "knowledge-reference"  // shared vendored KE data (#1236 fallback); orgId is always null
  | "reviewed-registry"    // AIE-006 reviewed Costbook references / source-authority registry
  | "document"             // AIE-011 admitted document passage; orgId is always null
  | "org-memory"           // Athena memory preference/fact, confidence-gated by writePolicy
  | "user-supplied"        // fact the contractor stated in their own request message
  | "owner-stated"         // contractor-stated amount on the stated-total path (fix-list item 17, part 2): the price's evidence is the contractor's statement, never a supplier price
  | "derived";             // deterministic computation over admitted evidence (AIE-018 formulas)

export interface EvidenceSource {
  kind: EvidenceKind;
  providerId: string;          // e.g. "tradeos.athena.context.costbook"
  providerVersion: string;
  sourceId: string;            // stable record id; "knowledge:<uuid>" for reference rows
  sourceVersion?: string;      // KE snapshot hash / catalog version when known
  sourceHash?: string;         // content hash of the admitted section (already exists)
  fetchedAt: string;           // ISO; when the assembler admitted it
  ttlMs?: number;              // carried from the section's AthenaFreshnessEvidence
  expiresAt?: string;          // ISO; carried from the section's AthenaFreshnessEvidence —
                               // Slice 4 needs it for the response-time freshness re-check
  asOfDate?: string;           // ISO; when the underlying datum was recorded/observed, when known
  provenanceStatus: CostDataProvenanceStatus; // "documented" | "unverified-legacy" | "placeholder"
  orgId: string | null;        // requesting org, or null for shared reference data
}

export type ClaimState = "verified" | "unverified" | "stale" | "conflicting" | "unknown";

export interface AthenaClaim {
  id: string;                  // deterministic: hash(kind + subjectId + sourceId + field + value)
  kind: ClaimKind;
  subjectId: string;           // canonical subject identity — conflicts compare only
                               // within one subject, never across different materials
  field: string;               // e.g. "unitCost", "totalPrice", "permitRequired"
  value: string;               // canonical rendering the model may repeat
  evidence: EvidenceSource[];  // one or more; see claims.ts for conflicts
  state: ClaimState;           // derived, see claims.ts
  reason?: string;             // AIE-003 Slice 2: the one-phrase reason for
                               // the state, decided at build time by
                               // deriveClaimState — the renderer tag carries
                               // it verbatim and never invents wording.
                               // Absent on `verified` claims.
  derivedAt: string;           // ISO; when the state was computed
  subjectAliases?: string[];   // other rendered names for the same subject
                               // (a job number alone, "estimate") the draft
                               // may bind the value to — Gate 2 indexes the
                               // claim under each alias as well as the
                               // subject name in `value`
  inputClaimIds?: string[];    // for a derived claim: the input claim ids it
                               // was computed from — Slice 4 re-derives the
                               // derived claim from these at response time
  supersededBy?: string;       // claim id, when a conflicting claim was resolved
}

/** Response-time evidence states of distinct claims asserted in a delivered draft. */
export interface AthenaDraftEvidence {
  verified: number;
  unverified: number;
  stale: number;
}

export interface AthenaKernelResult {
  success: boolean;
  executionId: string;
  traceId: string;
  state: AthenaKernelState;
  summary: string;
  message: string | null;
  warnings: AthenaWarning[];
  followUps: AthenaFollowUp[];
  contextUsed: AthenaContextUsedEntry[];
  /**
   * AIE-003 Slice 1: the claim set built from the budget-admitted sections
   * (see claims.ts), attached alongside contextUsed. Computed and attached
   * only — not yet rendered or enforced. Absent when no context was
   * assembled for the request; empty when nothing admitted yields a claim.
   */
  claims?: AthenaClaim[];
  draftEvidence?: AthenaDraftEvidence;
  /**
   * Q3 automatic web-research finding attached to this turn (dark unless
   * ATHENA_WEB_RESEARCH_ENABLED + org opt-in + corpus miss). The label is
   * the D2 label verbatim; confirmation is always required and the
   * finding can never price a line or face a customer unconfirmed.
   */
  webResearch?: {
    status: "finding";
    findingId: string | null;
    label: string;
    expiresAt: string;
    confirmationRequired: true;
    /** Google Search Suggestions HTML unmodified (null when Google
     * sent none); the chat card renders it in a sandboxed iframe
     * alongside the grounded claim, as Google requires. */
    searchSuggestionsHtml: string | null;
  };
  telemetry: AthenaTelemetryReference;
  voiceConfirmation?: AthenaVoiceConfirmationChallenge;
  error?: AthenaToolError;
}

export interface AthenaRequestContextSection {
  requestId: string;
  traceId: string;
  executionId: string;
  requestSource: AthenaRequestSource;
  receivedAt: string;
  interaction?: Omit<AthenaInteractionContext, "voiceConfirmation">;
}
export interface AthenaOrganizationContextSection { orgId: string; }
export interface AthenaUserContextSection { userId: string; role: CanonicalRole; }
export interface AthenaPermissionSnapshot { role: CanonicalRole; permissions: string[]; }
export interface AthenaContextBudget { maxBytes: number; maxEstimatedTokens: number; maxProviderCount: number; }
export interface AthenaConversationContextSection {
  conversationId: string;
  history?: AthenaConversationHistoryTurn[];
  historyTruncated?: boolean;
}
export interface AthenaTelemetryContextSection { traceId: string; executionId: string; }

export interface AthenaFreshnessEvidence {
  status: "live" | "fresh" | "stale" | "unavailable";
  fetchedAt: string;
  expiresAt?: string;
  ttlMs?: number;
  cacheHit: boolean;
  sourceVersion?: string;
  sourceHash?: string;
  revalidatedAt?: string;
}

export interface AthenaProviderSection<TData = unknown> {
  status: "available" | "degraded" | "omitted" | "unavailable" | "denied";
  freshness: AthenaFreshnessEvidence;
  sensitivity: "public" | "internal" | "confidential" | "restricted";
  source: { providerId: string; providerVersion: string };
  data: TData;
  omittedFields: string[];
  maxItems: number;
  maxBytes: number;
  estimatedTokens?: number;
  truncationReason?: string;
  injectionScan?: { suspicious: boolean; matchedPatternNames: string[] };
  /**
   * Organization that owns this section's data, stamped by the assembler.
   * The provider boundary renders a section only when this stamp equals the
   * requesting organization. Sections without a stamp are dropped
   * (fail-closed): a section that cannot prove its tenant never reaches the
   * model. AIE-002.
   */
  orgId?: string;
}

export interface AthenaAIContext {
  version: "1.0.0";
  request: AthenaRequestContextSection;
  organization: AthenaOrganizationContextSection;
  user: AthenaUserContextSection;
  permissions: AthenaPermissionSnapshot;
  selectedScope: AthenaSelectedScope;
  budget: AthenaContextBudget;
  conversation?: AthenaConversationContextSection;
  telemetry: AthenaTelemetryContextSection;
  knowledgeEngine?: AthenaProviderSection;
  dispatch?: AthenaProviderSection;
  weather?: AthenaProviderSection;
  calendar?: AthenaProviderSection;
  customers?: AthenaProviderSection;
  estimates?: AthenaProviderSection;
  costbook?: AthenaProviderSection;
  inventory?: AthenaProviderSection;
  notifications?: AthenaProviderSection;
  memory?: AthenaProviderSection;
  mobile?: AthenaProviderSection;
}

export type AthenaCapability = "draft_response" | "mutate_business_record";
export interface AthenaPermissionDecision {
  version: "1.0.0";
  orgId: string;
  userId: string;
  role: CanonicalRole;
  permissions: string[];
  capability: AthenaCapability;
  deniedFields: string[];
  decision: "allow" | "deny" | "approval_required";
  reasonCode: string;
}

export type AthenaTelemetrySpanType = "kernel" | "context" | "planner" | "tool" | "action" | "approval" | "memory" | "event" | "model";
export type AthenaTelemetryStatus = "ok" | "error" | "denied" | "degraded";
export type AthenaTelemetryRedaction = "none" | "metadata_only" | "field_redacted" | "payload_omitted";
export interface AthenaTelemetryCost { provider?: string; model?: string; inputTokens?: number; outputTokens?: number; estimatedUsd?: number; }
export interface AthenaTelemetryRecord {
  id: string;
  version: "1.0.0";
  orgId: string;
  requestId: string;
  traceId: string;
  executionId: string;
  spanType: AthenaTelemetrySpanType;
  status: AthenaTelemetryStatus;
  durationMs: number;
  redaction: AthenaTelemetryRedaction;
  cost?: AthenaTelemetryCost;
  metadata: Record<string, unknown>;
}

export type AthenaCancellationReason = "user_cancelled" | "client_closed" | "deadline_exceeded" | "provider_timeout" | "shutdown";
