type LogLevel = "info" | "warn" | "error";

interface LogMeta {
  [key: string]: unknown;
}

const SENSITIVE_KEY = /(?:authorization|cookie|password|secret|token|api[_-]?key|database[_-]?url|request[_-]?body|response[_-]?body|raw[_-]?body|body)/i;
const BEARER_VALUE = /\bBearer\s+[^\s,]+/gi;
const SENSITIVE_QUERY_VALUE = /([?&](?:access_token|api[_-]?key|code|password|refresh_token|secret|session|signature|state|token)=)[^&#\s]*/gi;
// Error messages routinely embed connection strings and KEY=value pairs
// (e.g. a Prisma/driver failure quoting DATABASE_URL=postgres://user:pass@…).
// Those survive key-based redaction because they live inside a message
// string, so scrub the value shapes directly.
const CONNECTION_STRING_VALUE = /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s"']+/gi;
// Userinfo lives only in the authority: excluding ? and # keeps a
// query/fragment that merely looks like user:pass@host intact.
const URL_USERINFO_VALUE = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s:?#]+:[^/@\s?#]+@/gi;
// Bounded key affixes: unbounded repetitions around the sensitive word
// scan quadratically on long word runs (this runs on every log line,
// including request URLs). Real assignment keys are far shorter than
// 32+32 affix characters.
const SENSITIVE_ASSIGNMENT_VALUE = /\b([A-Za-z0-9_]{0,32}(?:password|secret|token|api[_-]?key|database[_-]?url|private[_-]?key)[A-Za-z0-9_]{0,32})\s*=\s*(?:"[^"]*"|'[^']*'|[^\s,;&#"']+)/gi;

function sanitizeString(value: string): string {
  return value
    .replace(BEARER_VALUE, "Bearer [REDACTED]")
    .replace(SENSITIVE_QUERY_VALUE, "$1[REDACTED]")
    .replace(CONNECTION_STRING_VALUE, "$1://[REDACTED]")
    .replace(URL_USERINFO_VALUE, "$1[REDACTED]@")
    .replace(SENSITIVE_ASSIGNMENT_VALUE, "$1=[REDACTED]");
}

function sanitizeValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === "string") return sanitizeString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 6 || seen.has(value)) return "[REDACTED]";

  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, seen, depth + 1));

  const sanitized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    sanitized[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : sanitizeValue(child, seen, depth + 1);
  }
  return sanitized;
}

export function sanitizeLogMeta(meta: LogMeta = {}): LogMeta {
  return sanitizeValue(meta, new WeakSet<object>(), 0) as LogMeta;
}

function writeLog(level: LogLevel, message: string, meta: LogMeta = {}): void {
  // Logging must never replace the outcome it describes: several callers
  // log inside best-effort catches whose whole contract is preserving the
  // original result, and meta can carry hostile getters or unserializable
  // values. A failed log line degrades to a fixed marker, never a throw.
  let line: string;
  try {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...sanitizeLogMeta(meta),
    };
    line = JSON.stringify(entry);
  } catch {
    line = JSON.stringify({ timestamp: new Date().toISOString(), level, message, logSerializationFailed: true });
  }

  try {
    if (level === "error") {
      console.error(line);
      return;
    }
    if (level === "warn") {
      console.warn(line);
      return;
    }
    console.log(line);
  } catch {
    // Console itself is unavailable; nothing safe left to do.
  }
}

// Bounded, sanitizer-ready fields for logging an original error at a
// conversion point (where a safe reason code replaces it for callers and
// audit). Error class/message/stack only — never prompt/response content,
// customer data, or arbitrary error properties, which could carry payloads.
// Message and stack are truncated so a pathological error cannot flood the
// log line; sanitizeLogMeta scrubs token-like values inside them at write.
const MAX_ERROR_MESSAGE_LENGTH = 1_000;
const MAX_ERROR_STACK_LENGTH = 4_000;

export function errorLogFields(error: unknown): {
  errorClass: string;
  error: { name: string; message: string; stack?: string } | string;
} {
  // Non-throwing by contract (callers log inside best-effort catches):
  // String() throws on null-prototype objects, and name/message/stack
  // getters can throw on hostile errors. Sanitize BEFORE truncating so
  // the length bound cannot strip a credential's closing delimiter and
  // leave it unmatchable for the assignment redactor.
  try {
    if (error instanceof Error) {
      const name = typeof error.name === "string" ? error.name : "Error";
      const message = typeof error.message === "string" ? error.message : "";
      const stack = typeof error.stack === "string" ? error.stack : undefined;
      return {
        errorClass: name,
        error: {
          name,
          message: sanitizeString(message).slice(0, MAX_ERROR_MESSAGE_LENGTH),
          ...(stack ? { stack: sanitizeString(stack).slice(0, MAX_ERROR_STACK_LENGTH) } : {}),
        },
      };
    }
    return { errorClass: typeof error, error: sanitizeString(String(error)).slice(0, MAX_ERROR_MESSAGE_LENGTH) };
  } catch {
    return { errorClass: "unknown", error: "[unserializable error]" };
  }
}

export function logInfo(message: string, meta?: LogMeta): void {
  writeLog("info", message, meta);
}

export function logWarn(message: string, meta?: LogMeta): void {
  writeLog("warn", message, meta);
}

export function logError(message: string, meta?: LogMeta): void {
  writeLog("error", message, meta);
}
