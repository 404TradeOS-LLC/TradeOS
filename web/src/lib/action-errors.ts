// Shared web server-action error handling (bug-class audit Dec 19, 2026,
// finding 1 + logging standard; fix-order Steps 2a/2b — all web server
// actions/routes migrated, ESLint rule error-level with no exemptions).
//
// Before this helper, money/customer actions converted every non-API error
// to "Something went wrong." with no server log anywhere — the exact
// silent-failure shape that hid the Documents upload bug (#1473). The
// contract here is observability only; user messages and return shapes at
// migrated call sites are unchanged:
//
// - Domain ApiClientError 4xx: message passes through, NO log. The backend
//   definitively rejected the request and owns that record; logging every
//   validation/conflict rejection would bury real failures.
// - ApiClientError outside 400-499 (5xx, or a malformed 2xx response that
//   apiFetch surfaces with its successful status): message passes through
//   (unchanged behavior) AND one
//   structured log line is emitted, because the web action context (which
//   action, which entity) exists nowhere else.
// - Any other error (network, malformed response, coding error, non-Error
//   throw): one structured log line, generic fallback message returned.
//
// Callers pass only stable action names and entity identifiers as context.
// Never pass tokens, request/response bodies, or customer PII — the log
// record is built from context plus the sanitized error name/message/stack.
//
// No imports on purpose (same pattern as proposal-status-check.ts): this
// module executes directly in node:test, so ApiClientError is recognized
// structurally (name + numeric status, as set by web/src/lib/api.ts)
// instead of importing the server-only api module. Callers are server
// actions/routes, so the console log lands in server logs.

export interface ActionErrorContext {
  /** Stable action name, e.g. "recordInvoicePaymentAction". */
  action: string;
  /** Entity identifiers only (invoiceId, proposalId, projectId, ...). */
  [key: string]: string | number | boolean | undefined;
}

export interface ActionErrorOptions {
  /** User message for unexpected errors. Defaults to "Something went wrong." */
  fallbackMessage?: string;
  /**
   * Preserve legacy sites that surfaced any Error's message to the user
   * (portal proposal accept/decline). The error still logs; only the
   * returned message differs. New call sites must not opt in.
   */
  passthroughErrorMessage?: boolean;
}

export interface LogActionErrorOptions {
  level?: "error" | "warn";
  /**
   * Log even domain ApiClientError 4xx. For best-effort swallows (audit
   * standard: log at warn with reason) where the failure would otherwise
   * leave no record at all.
   */
  logDomainErrors?: boolean;
}

const GENERIC_MESSAGE = "Something went wrong.";
const EVENT = "web_action_unexpected_error";

interface ApiClientErrorLike {
  name: string;
  message: string;
  status: number;
}

function asApiClientError(error: unknown): ApiClientErrorLike | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as { name?: unknown; message?: unknown; status?: unknown };
  if (record.name !== "ApiClientError") return null;
  if (typeof record.status !== "number" || typeof record.message !== "string") return null;
  return { name: record.name, message: record.message, status: record.status };
}

/** Only a definitive 4xx rejection is a domain error; 5xx and malformed 2xx are unexpected. */
function isDomainStatus(status: number): boolean {
  return status >= 400 && status <= 499;
}

function sanitize(value: string, maxLength: number): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[redacted]")
    .slice(0, maxLength);
}

function emitLog(error: unknown, context: ActionErrorContext, level: "error" | "warn"): void {
  const apiError = asApiClientError(error);
  const record: Record<string, string | number | boolean> = { event: EVENT };
  for (const [key, value] of Object.entries(context)) {
    if (value === undefined) continue;
    record[key] = typeof value === "string" ? sanitize(value, 200) : value;
  }
  if (error instanceof Error) {
    record.errorName = error.name;
    record.errorMessage = sanitize(error.message, 500);
    if (error.stack) record.errorStack = sanitize(error.stack, 4000);
  } else {
    record.errorName = "NonErrorThrow";
    record.errorMessage = sanitize(String(error), 500);
  }
  if (apiError) record.status = apiError.status;
  const line = JSON.stringify(record);
  if (level === "warn") console.warn(line);
  else console.error(line);
}

/**
 * Emit one structured server log for an unexpected action error. Returns
 * true when a line was emitted. Domain ApiClientError 4xx is skipped
 * unless logDomainErrors is set (best-effort swallows).
 */
export function logActionError(
  error: unknown,
  context: ActionErrorContext,
  options: LogActionErrorOptions = {},
): boolean {
  const apiError = asApiClientError(error);
  if (apiError && isDomainStatus(apiError.status) && !options.logDomainErrors) return false;
  emitLog(error, context, options.level ?? "error");
  return true;
}

/**
 * Convert a caught action error to the exact user message the site
 * returned before migration, logging unexpected errors once. See the
 * module header for the ApiClientError policy.
 */
export function actionErrorMessage(
  error: unknown,
  context: ActionErrorContext,
  options: ActionErrorOptions = {},
): string {
  const apiError = asApiClientError(error);
  if (apiError) {
    if (!isDomainStatus(apiError.status)) emitLog(error, context, "error");
    return apiError.message;
  }
  emitLog(error, context, "error");
  if (options.passthroughErrorMessage && error instanceof Error) return error.message;
  return options.fallbackMessage ?? GENERIC_MESSAGE;
}
