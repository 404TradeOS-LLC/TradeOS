import { AthenaErrorCategory, AthenaToolError } from "./types";

// Normalizes every failure path (validation, authz/policy denial, timeout,
// cancellation, provider, service, unknown) into the safe user-facing
// AthenaToolError envelope from docs/athena/contracts/README.md. Callers
// must never forward raw error messages/stacks - only AthenaKernelError's
// own safeSummary, or a generic fallback, reaches the caller.
export class AthenaKernelError extends Error {
  public readonly code: string;
  public readonly category: AthenaErrorCategory;
  public readonly retryable: boolean;
  public readonly safeSummary: string;
  // Chargeable usage of a failed provider attempt, when the provider knows
  // it (a safety-blocked or empty Gemini response still consumes input
  // tokens). Internal only: normalizeAthenaError never forwards it, so it
  // never reaches a caller — the kernel uses it to persist the failed
  // attempt in the generation-run ledger so the daily spend cap counts it.
  public readonly inputTokens?: number;
  public readonly outputTokens?: number;
  public readonly estimatedUsd?: number;
  public readonly model?: string;
  // Upstream provider HTTP status and attempt count for a failed provider
  // call (e.g. Gemini 429 vs 503). Internal only, like the usage fields
  // above: normalizeAthenaError never forwards them, so they never reach a
  // caller — the kernel stamps them on the model telemetry span so a
  // provider failure is diagnosable after the fact instead of collapsing
  // every upstream outcome into one opaque code.
  public readonly providerStatus?: number;
  public readonly providerAttempts?: number;

  constructor(input: { code: string; category: AthenaErrorCategory; retryable: boolean; safeSummary: string; message?: string; inputTokens?: number; outputTokens?: number; estimatedUsd?: number; model?: string; providerStatus?: number; providerAttempts?: number }) {
    super(input.message ?? input.safeSummary);
    this.code = input.code;
    this.category = input.category;
    this.retryable = input.retryable;
    this.safeSummary = input.safeSummary;
    this.inputTokens = input.inputTokens;
    this.outputTokens = input.outputTokens;
    this.estimatedUsd = input.estimatedUsd;
    this.model = input.model;
    this.providerStatus = input.providerStatus;
    this.providerAttempts = input.providerAttempts;
  }
}

export function athenaValidationError(safeSummary: string, code = "athena_validation_failed"): AthenaKernelError {
  return new AthenaKernelError({ code, category: "validation", retryable: false, safeSummary });
}

export function athenaAuthorizationError(safeSummary: string, code = "athena_capability_not_available"): AthenaKernelError {
  return new AthenaKernelError({ code, category: "authorization", retryable: false, safeSummary });
}

export function athenaTimeoutError(safeSummary: string, code = "athena_deadline_exceeded"): AthenaKernelError {
  // Timeouts are terminal, not retryable: a timed-out draft already spent
  // up to the full provider/request deadline, and inviting a retry would
  // re-run the whole kernel (auth + context + another provider wait) and
  // re-burn the Fluid CPU the timeout just burned. Transport 5xx stays
  // retryable via athenaProviderError; only timeouts flip here.
  return new AthenaKernelError({ code, category: "timeout", retryable: false, safeSummary });
}

export function athenaCancellationError(safeSummary: string, code = "athena_cancelled"): AthenaKernelError {
  return new AthenaKernelError({ code, category: "timeout", retryable: false, safeSummary });
}

export function athenaProviderError(safeSummary: string, code = "athena_provider_unavailable", providerStatus?: number, providerAttempts?: number): AthenaKernelError {
  return new AthenaKernelError({ code, category: "provider", retryable: true, safeSummary, providerStatus, providerAttempts });
}

export function athenaServiceError(safeSummary: string, code = "athena_service_error"): AthenaKernelError {
  return new AthenaKernelError({ code, category: "service", retryable: false, safeSummary });
}

const GENERIC_SAFE_SUMMARY = "Athena could not complete this request.";

// Every kernel/telemetry span and the outer controller route errors through
// here before they can reach an HTTP response or a persisted execution
// record - it is the one place raw error messages/stacks are dropped.
export function normalizeAthenaError(error: unknown, correlationId: string): AthenaToolError {
  if (error instanceof AthenaKernelError) {
    return {
      code: error.code,
      category: error.category,
      retryable: error.retryable,
      safeSummary: error.safeSummary,
      correlationId,
    };
  }

  return {
    code: "athena_unknown_error",
    category: "unknown",
    retryable: false,
    safeSummary: GENERIC_SAFE_SUMMARY,
    correlationId,
  };
}
