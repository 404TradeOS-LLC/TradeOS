import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { isDocumentEmailKind, type OutboundEmailKind } from "./deliveryJournal";

/**
 * S074 durable auth/portal email outbox — sealed-payload contract.
 *
 * Bearer-material decision (Billy, 2026-12-18): a dedicated sealing key,
 * placed by Billy himself in staging and production as
 * `EMAIL_OUTBOX_SEALING_KEY`. Agents never generate, read, place, or print
 * the value. The delivery payload (recipient, raw token, expiry, invite
 * role) is sealed with AES-256-GCM via node:crypto before it touches the
 * outbox row, so no plaintext token or action link is retained at rest or
 * in logs. There is no plaintext fallback and no derivation from any other
 * secret (no HKDF from AUTH_JWT_SECRET): when the key is absent or invalid,
 * sealing fails closed and issuance does not commit a link without a
 * delivery record.
 *
 * Re-issue-on-retry is forbidden for every kind, and especially for portal
 * links: re-issuing would revoke the token already returned to staff.
 * Retries therefore re-send the sealed original payload under the original
 * provider Idempotency-Key (derived from the token digest at issuance and
 * stored on the row), so an ambiguous provider result (timeout after
 * acceptance) is reconciled by the provider's idempotency replay of that
 * same key before any new token could ever be sent — and no new token is
 * sent by this path at all.
 *
 * Key format: base64-encoded 32 bytes. `seal_key_id` on each row names the
 * key that sealed it so rotation is possible: set the new key as
 * EMAIL_OUTBOX_SEALING_KEY and keep the old one available as
 * EMAIL_OUTBOX_SEALING_KEY_PREVIOUS (with EMAIL_OUTBOX_SEALING_KEY_ID /
 * EMAIL_OUTBOX_SEALING_KEY_PREVIOUS_ID overrides) until every row sealed
 * under the old id has drained, then remove the previous key. When no
 * explicit id is configured the id is a truncated SHA-256 fingerprint of
 * the key bytes — an identifier, never key material.
 */

export const EMAIL_OUTBOX_MAX_ATTEMPTS = 5;
export const EMAIL_OUTBOX_BASE_DELAY_MS = 1_000;
/** Claim lease granted by tradeos_private.claim_email_outbox (migration). */
export const EMAIL_OUTBOX_CLAIM_LEASE_MS = 5 * 60_000;
/**
 * Resend retains an Idempotency-Key for 24 hours. A retry that would start
 * after that window (measured from the first potentially-accepted attempt)
 * can no longer be reconciled by idempotency replay and could duplicate a
 * still-valid bearer link, so the dispatcher dead-letters instead of
 * resending. No token is re-issued.
 */
export const EMAIL_OUTBOX_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60_000;

/**
 * The exact provider request body frozen at enqueue (or, when provider
 * configuration was incomplete at enqueue, frozen by the dispatcher before
 * the first send). Retries re-send this representation byte-identically
 * under the original Idempotency-Key: rebuilding from current configuration
 * (EMAIL_FROM, APP_BASE_URL, RESEND_TEMPLATE_MODE) or current rendering
 * code after an ambiguous result would pair the same key with a different
 * body and draw a terminal invalid_idempotent_request from the provider.
 */
export interface EmailProviderRequest {
  from: string;
  to: string[];
  subject?: string;
  html?: string;
  text?: string;
  template?: {
    id: "tradeos-password-reset" | "tradeos-team-invitation" | "tradeos-customer-portal-access";
    variables: Record<string, string>;
  };
}

/**
 * Sealed document summary for invoice/proposal send email. Amounts arrive
 * pre-formatted by the owning service (invoice cent-exact, proposal whole
 * dollars) so the email layer never re-prices or re-rounds a document.
 * `totalLabel` carries the D2 unverified/stale label from the proposal
 * send gate when one applies; it must reach the customer verbatim.
 * Lines are capped by the caller so the sealed payload stays well under
 * the outbox column bound; the full document remains the PDF/portal.
 */
export interface EmailDocumentPayload {
  companyName: string;
  projectName: string;
  /** e.g. "Invoice #3" or "Proposal". */
  documentLabel: string;
  /** Pre-formatted total, e.g. "$970.00" (invoice) or "$700" (proposal). */
  amountLabel: string;
  totalLabel?: string | null;
  dueDateLabel?: string | null;
  lines?: Array<{ description: string; amountLabel: string; label?: string | null }>;
  /** Count of lines omitted from `lines` by the caller's cap. */
  omittedLineCount?: number;
}

export interface EmailOutboxPayload {
  to: string;
  /** Bearer kinds only. Document kinds never carry a token. */
  token?: string;
  /** Bearer kinds only (link expiry). Document email does not expire. */
  expiresAt?: string;
  role?: "dispatcher" | "technician";
  /** Document kinds only. */
  document?: EmailDocumentPayload;
  /** security_notice only: allowlisted notice label, never a code/secret. */
  notice?: string;  /** Frozen provider request; absent only until first dispatch freezes it. */
  providerRequest?: EmailProviderRequest;
}

export interface SealedEmailOutboxPayload {
  sealedPayload: string;
  sealKeyId: string;
}

export class EmailOutboxSealingError extends Error {
  readonly code: "sealing_key_missing" | "sealing_key_invalid" | "sealing_key_unavailable" | "sealed_payload_invalid";

  constructor(code: EmailOutboxSealingError["code"]) {
    super(`Email outbox sealing failed closed (${code})`);
    this.name = "EmailOutboxSealingError";
    this.code = code;
  }
}

interface SealingKey {
  id: string;
  key: Buffer;
}

function parseSealingKey(raw: string | undefined, idOverride: string | undefined): SealingKey | null {
  const value = raw?.trim();
  if (!value) return null;
  let key: Buffer;
  try {
    key = Buffer.from(value, "base64");
  } catch {
    throw new EmailOutboxSealingError("sealing_key_invalid");
  }
  // Buffer.from tolerates junk; require a canonical base64 round-trip of
  // exactly 32 bytes so a mistyped secret fails closed instead of silently
  // sealing under a truncated or padded key.
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new EmailOutboxSealingError("sealing_key_invalid");
  }
  const id = idOverride?.trim() || createHash("sha256").update(key).digest("hex").slice(0, 16);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
    throw new EmailOutboxSealingError("sealing_key_invalid");
  }
  return { id, key };
}

function currentSealingKey(env: NodeJS.ProcessEnv = process.env): SealingKey {
  const parsed = parseSealingKey(env.EMAIL_OUTBOX_SEALING_KEY, env.EMAIL_OUTBOX_SEALING_KEY_ID);
  if (!parsed) throw new EmailOutboxSealingError("sealing_key_missing");
  return parsed;
}

function sealingKeyById(sealKeyId: string, env: NodeJS.ProcessEnv = process.env): SealingKey {
  const candidates = [
    parseSealingKey(env.EMAIL_OUTBOX_SEALING_KEY, env.EMAIL_OUTBOX_SEALING_KEY_ID),
    parseSealingKey(env.EMAIL_OUTBOX_SEALING_KEY_PREVIOUS, env.EMAIL_OUTBOX_SEALING_KEY_PREVIOUS_ID),
  ];
  const match = candidates.find((candidate): candidate is SealingKey => candidate !== null && candidate.id === sealKeyId);
  if (!match) throw new EmailOutboxSealingError("sealing_key_unavailable");
  return match;
}

/** True when a valid current sealing key is configured. Never exposes it. */
export function isEmailOutboxSealingConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    currentSealingKey(env);
    return true;
  } catch {
    return false;
  }
}

function aad(kind: OutboundEmailKind, dedupeKey: string): Buffer {
  return Buffer.from(`tradeos-email-outbox:v1:${kind}:${dedupeKey}`, "utf8");
}

export function sealEmailOutboxPayload(
  kind: OutboundEmailKind,
  dedupeKey: string,
  payload: EmailOutboxPayload,
  env: NodeJS.ProcessEnv = process.env,
): SealedEmailOutboxPayload {
  const { id, key } = currentSealingKey(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(kind, dedupeKey));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  // v1.<iv>.<tag>.<ciphertext>, each base64url. No plaintext anywhere.
  const sealedPayload = ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
  return { sealedPayload, sealKeyId: id };
}

export function unsealEmailOutboxPayload(
  kind: OutboundEmailKind,
  dedupeKey: string,
  sealedPayload: string,
  sealKeyId: string,
  env: NodeJS.ProcessEnv = process.env,
): EmailOutboxPayload {
  const { key } = sealingKeyById(sealKeyId, env);
  const parts = sealedPayload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new EmailOutboxSealingError("sealed_payload_invalid");
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16) throw new Error("bad sealed payload shape");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad(kind, dedupeKey));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext) as Partial<EmailOutboxPayload>;
    // Kind-discriminated shape: bearer kinds must carry token + expiry and
    // no document; document kinds must carry a document summary and no
    // bearer material. A cross-shaped payload is corrupt, never coerced.
    const bearerShape =
      !isDocumentEmailKind(kind) &&
      typeof parsed.token === "string" && parsed.token.length > 0 &&
      typeof parsed.expiresAt === "string" && Number.isFinite(Date.parse(parsed.expiresAt)) &&
      parsed.document === undefined;
    const documentShape =
      isDocumentEmailKind(kind) &&
      parsed.token === undefined && parsed.expiresAt === undefined && parsed.role === undefined &&
      isEmailDocumentPayload(parsed.document);
    if (
      typeof parsed.to !== "string" || parsed.to.length === 0 ||
      (!bearerShape && !documentShape) ||
      (parsed.role !== undefined && parsed.role !== "dispatcher" && parsed.role !== "technician") ||
      (parsed.notice !== undefined && (typeof parsed.notice !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(parsed.notice))) ||
      (parsed.providerRequest !== undefined && !isEmailProviderRequest(parsed.providerRequest))
    ) {
      throw new Error("bad sealed payload fields");
    }
    return {
      to: parsed.to,
      ...(bearerShape ? { token: parsed.token, expiresAt: parsed.expiresAt } : {}),
      ...(documentShape ? { document: parsed.document } : {}),
      ...(parsed.role ? { role: parsed.role } : {}),
      ...(parsed.notice ? { notice: parsed.notice } : {}),
      ...(parsed.providerRequest ? { providerRequest: parsed.providerRequest } : {}),
    };
  } catch (error) {
    if (error instanceof EmailOutboxSealingError) throw error;
    throw new EmailOutboxSealingError("sealed_payload_invalid");
  }
}

function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isEmailDocumentPayload(value: unknown): value is EmailDocumentPayload {
  if (!value || typeof value !== "object") return false;
  const doc = value as Partial<EmailDocumentPayload>;
  if (
    !isBoundedString(doc.companyName, 200) ||
    !isBoundedString(doc.projectName, 300) ||
    !isBoundedString(doc.documentLabel, 100) ||
    !isBoundedString(doc.amountLabel, 64)
  ) {
    return false;
  }
  if (doc.totalLabel !== undefined && doc.totalLabel !== null && !isBoundedString(doc.totalLabel, 300)) return false;
  if (doc.dueDateLabel !== undefined && doc.dueDateLabel !== null && !isBoundedString(doc.dueDateLabel, 100)) return false;
  if (doc.omittedLineCount !== undefined &&
    (!Number.isInteger(doc.omittedLineCount) || doc.omittedLineCount < 0 || doc.omittedLineCount > 100_000)) {
    return false;
  }
  if (doc.lines !== undefined) {
    if (!Array.isArray(doc.lines) || doc.lines.length > 25) return false;
    for (const line of doc.lines) {
      if (!line || typeof line !== "object") return false;
      if (!isBoundedString(line.description, 200) || !isBoundedString(line.amountLabel, 64)) return false;
      if (line.label !== undefined && line.label !== null && !isBoundedString(line.label, 300)) return false;
    }
  }
  return true;
}

function isEmailProviderRequest(value: unknown): value is EmailProviderRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<EmailProviderRequest>;
  if (typeof request.from !== "string" || request.from.length === 0 || request.from.length > 512) return false;
  if (!Array.isArray(request.to) || request.to.length !== 1 || typeof request.to[0] !== "string" || request.to[0].length === 0) return false;
  const inline =
    typeof request.subject === "string" && request.subject.length > 0 &&
    typeof request.html === "string" && request.html.length > 0 &&
    typeof request.text === "string" && request.text.length > 0 &&
    request.template === undefined;
  const templated =
    request.subject === undefined && request.html === undefined && request.text === undefined &&
    request.template !== undefined &&
    ["tradeos-password-reset", "tradeos-team-invitation", "tradeos-customer-portal-access"].includes(request.template.id) &&
    typeof request.template.variables === "object" && request.template.variables !== null &&
    Object.values(request.template.variables).every((variable) => typeof variable === "string");
  return inline || templated;
}

/**
 * Bounded provider-failure classification (S038 contract: five attempts
 * maximum, deterministic exponential delays beginning at one second, bounded
 * reason codes only — raw provider messages, tokens, and recipient
 * plaintext are never persisted or logged by this path).
 */
export interface EmailOutboxFailure {
  code: string;
  retryable: boolean;
}

export function classifyEmailOutboxFailure(error: unknown): EmailOutboxFailure {
  if (error instanceof EmailOutboxSealingError) {
    // A missing/rotated-away key may be restored by the operator, so the
    // row retries within the bound instead of dead-lettering on first
    // sight; a corrupt payload can never succeed.
    return { code: error.code, retryable: error.code !== "sealed_payload_invalid" };
  }
  // Allowlisted provider error codes only (EmailProviderError drops every
  // other value): Resend documents concurrent_idempotent_requests (409) as
  // safe to retry — the original request is still in flight — while
  // invalid_idempotent_request (409, same key with a different body) is
  // terminal and must stay distinct so it is never retried into a duplicate.
  const providerCode =
    error && typeof error === "object" && typeof (error as { providerCode?: unknown }).providerCode === "string"
      ? (error as { providerCode: string }).providerCode
      : undefined;
  if (providerCode === "concurrent_idempotent_requests") {
    return { code: "provider_concurrent_idempotent_requests", retryable: true };
  }
  if (providerCode === "invalid_idempotent_request") {
    return { code: "provider_invalid_idempotent_request", retryable: false };
  }
  const statusCode =
    error && typeof error === "object" && typeof (error as { statusCode?: unknown }).statusCode === "number"
      ? (error as { statusCode: number }).statusCode
      : undefined;
  if (statusCode !== undefined) {
    // A 409 whose provider code is unknown/unreadable may be the
    // retry-safe concurrent conflict; retrying under the same
    // Idempotency-Key with the frozen identical body cannot duplicate,
    // and the attempt bound plus 24-hour window still cap it. Only an
    // explicitly readable invalid_idempotent_request is terminal (above).
    if (statusCode === 408 || statusCode === 409 || statusCode === 429 || statusCode >= 500) {
      return { code: `provider_http_${statusCode}`, retryable: true };
    }
    return { code: `provider_http_${statusCode}`, retryable: false };
  }
  if (error instanceof Error && /not configured/i.test(error.message)) {
    return { code: "provider_not_configured", retryable: true };
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return { code: "provider_timeout", retryable: true };
  }
  // Unknown transport failure: the provider may or may not have accepted.
  // Retrying under the same Idempotency-Key is the reconciliation.
  return { code: "provider_unreachable", retryable: true };
}

/** Deterministic S038 backoff: 1s * 2^attempt after the given attempt. */
export function emailOutboxNextAttemptAt(attempt: number, now = new Date()): Date {
  return new Date(now.getTime() + EMAIL_OUTBOX_BASE_DELAY_MS * 2 ** attempt);
}
