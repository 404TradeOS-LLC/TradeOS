export class AthenaClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AthenaClientError";
    this.status = status;
  }
}

export type AthenaKernelState =
  | "created"
  | "context_building"
  | "routing"
  | "planning"
  | "policy_check"
  | "awaiting_approval"
  | "executing"
  | "degraded"
  | "needs_clarification"
  | "partially_succeeded"
  | "succeeded"
  | "failed"
  | "denied"
  | "expired"
  | "cancelled";

export interface AthenaSelectedScope {
  customerId?: string;
  projectId?: string;
  jobId?: string;
  estimateId?: string;
  invoiceId?: string;
  page?: string;
}

export interface AthenaWarning {
  code: string;
  message: string;
}

export interface AthenaFollowUp {
  kind: "question" | "action";
  label: string;
}

export interface AthenaContextUsedEntry {
  providerId: string;
  label: string;
  itemCount: number;
  modelInput?: "withheld-budget";
  // AIE-005 Slice 4: the claims built from this provider's section —
  // claim id + assembly state per claim. Optional: older responses and
  // sections that yield no claims omit it. Claim ids are hashes; no raw
  // text or internal source ids ride here.
  claims?: Array<{
    claimId: string;
    state: "verified" | "unverified" | "stale" | "conflicting" | "unknown";
  }>;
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
  // Older kernel responses omit this field.
  contextUsed?: AthenaContextUsedEntry[];
  draftEvidence?: {
    verified: number;
    unverified: number;
    stale: number;
  };
  // Automatic web-research finding attached to this turn (dark unless
  // enabled + opted in). searchSuggestionsHtml is Google's Search
  // Suggestions markup unmodified, rendered in a sandboxed iframe
  // alongside the grounded summary; null when Google sent none.
  webResearch?: {
    status: "finding";
    findingId: string | null;
    label: string;
    expiresAt: string;
    confirmationRequired: true;
    searchSuggestionsHtml: string | null;
  };
  telemetry: {
    traceId: string;
    executionId: string;
  };
  error?: {
    code: string;
    category: "validation" | "authorization" | "conflict" | "timeout" | "provider" | "service" | "unknown";
    retryable: boolean;
    safeSummary: string;
    correlationId: string;
  };
}

export interface AthenaDictationInput {
  transcript: string;
  source: "web_speech" | "keyboard_mic" | "native_ios";
  locale: string;
  confidence?: number;
  isFinal: true;
  platform: "ios" | "android" | "web";
}

export interface AthenaStoredPhotoInput {
  projectId: string;
  fileId: string;
}

export interface AthenaTransportCapabilities {
  voiceEnabled: boolean;
  photoIntakeEnabled: boolean;
  conversationsEnabled: boolean;
  materialIntakeLiveExtractionEnabled: boolean;
}

export interface AthenaChatInput {
  message: string;
  photo?: string;
  /** Stored project photo by ids only — never a URL/path (#870). */
  storedPhoto?: AthenaStoredPhotoInput;
  /** Final-transcript provenance; requires channel "voice". No audio. */
  dictation?: AthenaDictationInput;
  conversationId?: string;
  selectedScope?: AthenaSelectedScope;
  channel?: "text" | "mobile" | "voice";
  viewportClass?: "compact" | "regular";
  idempotencyKey?: string;
}

const ATHENA_KERNEL_STATES = new Set<AthenaKernelState>([
  "created",
  "context_building",
  "routing",
  "planning",
  "policy_check",
  "awaiting_approval",
  "executing",
  "degraded",
  "needs_clarification",
  "partially_succeeded",
  "succeeded",
  "failed",
  "denied",
  "expired",
  "cancelled",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAthenaKernelResult(value: unknown): value is AthenaKernelResult {
  if (!isRecord(value)) return false;
  if (typeof value.success !== "boolean") return false;
  if (typeof value.executionId !== "string" || typeof value.traceId !== "string") return false;
  if (typeof value.state !== "string" || !ATHENA_KERNEL_STATES.has(value.state as AthenaKernelState)) return false;
  if (typeof value.summary !== "string") return false;
  if (value.message !== null && typeof value.message !== "string") return false;
  if (!Array.isArray(value.warnings) || !Array.isArray(value.followUps)) return false;
  if (value.webResearch !== undefined) {
    // A grounded turn whose suggestions payload is malformed/oversized
    // must not render the claim without them — reject the result.
    if (!isRecord(value.webResearch)) return false;
    const suggestions = value.webResearch.searchSuggestionsHtml;
    if (
      suggestions !== null &&
      suggestions !== undefined &&
      (typeof suggestions !== "string" ||
        suggestions.length === 0 ||
        suggestions.length > 65_536)
    ) {
      return false;
    }
  }
  if (!isRecord(value.telemetry)) return false;
  if (typeof value.telemetry.traceId !== "string" || typeof value.telemetry.executionId !== "string") return false;
  return true;
}

function getProxyErrorMessage(body: unknown): string {
  if (isRecord(body) && typeof body.error === "string") return body.error;
  return "Request failed";
}

export async function sendAthenaMessage(input: AthenaChatInput): Promise<AthenaKernelResult> {
  const response = await fetch("/api/proxy/athena/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: input.message,
      photo: input.photo,
      storedPhoto: input.storedPhoto,
      dictation: input.dictation,
      conversationId: input.conversationId,
      selectedScope: input.selectedScope,
      interaction: {
        channel: input.channel ?? "text",
        platform: "web",
        viewportClass: input.viewportClass ?? "regular",
        connectivity: "online",
      },
      idempotencyKey: input.idempotencyKey,
    }),
  });

  const text = await response.text();
  let body: unknown = undefined;

  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new AthenaClientError(response.ok ? "Invalid Athena response" : "Request failed", response.status);
    }
  }

  // Athena intentionally returns its full result envelope for terminal
  // non-2xx states such as denied, failed, expired, provider failure, and
  // conflict. Preserve that typed result so the workspace can render the
  // safe summary, warnings, follow-ups, and trace references.
  if (isAthenaKernelResult(body)) return body;

  if (!response.ok) {
    throw new AthenaClientError(getProxyErrorMessage(body), response.status);
  }

  throw new AthenaClientError("Invalid Athena response", response.status);
}

export function isAthenaRetryableClientError(error: unknown): boolean {
  // A thrown non-AthenaClientError is typically a transport/runtime failure where
  // the server outcome is ambiguous. Preserve the idempotency key for a retry.
  if (!(error instanceof AthenaClientError)) return true;

  // Deterministic client/auth/configuration outcomes require a changed input,
  // session, or deployment state. Retry only timeouts/rate limits/server faults.
  // 504 is excluded: a timed-out draft is terminal on the backend
  // (retryable:false) after already spending its full provider/request
  // deadline, so offering "Retry safely" would re-burn a whole draft.
  // The user can still send the message again as a new request.
  return error.status === 408 || error.status === 429 || (error.status >= 500 && error.status !== 504);
}

export function describeAthenaClientError(error: unknown): string {
  if (error instanceof AthenaClientError) {
    if (error.status === 404) return "Athena is not enabled in this environment yet.";
    if (error.status === 403) return "Athena could not perform that request with your current access.";
    if (error.status === 409) return "Athena found a conflict and did not apply the requested change.";
    if (error.status === 504) return "Athena timed out before the request could complete.";
    return error.message || "Athena could not complete that request.";
  }
  return error instanceof Error ? error.message : "Athena could not complete that request.";
}
