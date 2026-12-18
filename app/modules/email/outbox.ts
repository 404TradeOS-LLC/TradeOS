import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { OutboundEmailKind } from "./deliveryJournal";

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

export interface EmailOutboxPayload {
  to: string;
  token: string;
  expiresAt: string;
  role?: "dispatcher" | "technician";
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
    if (
      typeof parsed.to !== "string" || parsed.to.length === 0 ||
      typeof parsed.token !== "string" || parsed.token.length === 0 ||
      typeof parsed.expiresAt !== "string" || !Number.isFinite(Date.parse(parsed.expiresAt)) ||
      (parsed.role !== undefined && parsed.role !== "dispatcher" && parsed.role !== "technician")
    ) {
      throw new Error("bad sealed payload fields");
    }
    return { to: parsed.to, token: parsed.token, expiresAt: parsed.expiresAt, ...(parsed.role ? { role: parsed.role } : {}) };
  } catch (error) {
    if (error instanceof EmailOutboxSealingError) throw error;
    throw new EmailOutboxSealingError("sealed_payload_invalid");
  }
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
  const statusCode =
    error && typeof error === "object" && typeof (error as { statusCode?: unknown }).statusCode === "number"
      ? (error as { statusCode: number }).statusCode
      : undefined;
  if (statusCode !== undefined) {
    if (statusCode === 408 || statusCode === 429 || statusCode >= 500) {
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
