import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * App-level TOTP core (design: workspace totp-enrollment-design/DESIGN.md,
 * Billy direction 2026-12-23 "finish all of them"; dark-flagged).
 *
 * RFC 4226/6238 with node:crypto only — no new backend dependency, matching
 * the house pattern (scrypt passwords, AES-256-GCM outbox sealing, SHA-256
 * opaque-token hashing). Secrets are sealed under a DEDICATED
 * TOTP_SECRET_ENCRYPTION_KEY (base64 32 bytes, CI-generated masked via the
 * secret-rotation allowlist; value never seen by an agent), never derived
 * from AUTH_JWT_SECRET or the outbox sealing key. Fail closed: absent or
 * invalid key => enrollment/challenge unavailable and the enforcement gate
 * does not wave enrolled users through.
 *
 * Flags (env, default OFF): TOTP_ENROLLMENT_ENABLED gates starting new
 * enrollment/replace; TOTP_ENFORCEMENT_ENABLED gates the resolveAuthContext
 * MFA gate + org-policy enrollment requirement. Challenge verification for
 * an already-enabled credential is NEVER flag-gated: rolling it back would
 * recreate the old 501 lockout (design §12).
 */

export function isTotpEnrollmentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TOTP_ENROLLMENT_ENABLED === "true";
}

export function isTotpEnforcementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TOTP_ENFORCEMENT_ENABLED === "true";
}

// ---------------------------------------------------------------- base32

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const normalized = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of normalized) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 input");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// ---------------------------------------------------------------- RFC 6238

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totpStepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

export function totpCodeAt(secret: Buffer, nowMs: number): string {
  return hotp(secret, totpStepAt(nowMs));
}

/**
 * Verify a 6-digit code within ±1 step. Returns the matched step (for
 * replay rejection: matched step must exceed last_used_step) or null.
 * Constant-time compare per candidate.
 */
export function verifyTotpCode(secret: Buffer, code: string, nowMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const currentStep = totpStepAt(nowMs);
  const candidate = Buffer.from(code, "utf8");
  let matched: number | null = null;
  for (const step of [currentStep - 1, currentStep, currentStep + 1]) {
    if (step < 0) continue;
    const expected = Buffer.from(hotp(secret, step), "utf8");
    if (expected.length === candidate.length && timingSafeEqual(expected, candidate)) {
      matched = step;
    }
  }
  return matched;
}

export function generateTotpSecret(): Buffer {
  return randomBytes(20); // 160-bit, design §3
}

export function buildOtpauthUri(email: string, secret: Buffer): string {
  const label = encodeURIComponent(`TradeOS:${email}`);
  const params = new URLSearchParams({
    secret: base32Encode(secret),
    issuer: "TradeOS",
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function groupedManualKey(secret: Buffer): string {
  return base32Encode(secret).replace(/(.{4})/g, "$1 ").trim();
}

// ---------------------------------------------------------------- secret box

export class TotpKeyError extends Error {
  readonly code: "totp_key_missing" | "totp_key_invalid" | "totp_key_unavailable" | "totp_secret_invalid";
  constructor(code: TotpKeyError["code"]) {
    super(`TOTP secret encryption unavailable (${code})`);
    this.name = "TotpKeyError";
    this.code = code;
  }
}

interface TotpKey {
  id: string;
  key: Buffer;
}

function parseTotpKey(raw: string | undefined, idOverride: string | undefined): TotpKey | null {
  const value = raw?.trim();
  if (!value) return null;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new TotpKeyError("totp_key_invalid");
  }
  const id = idOverride?.trim() || createHash("sha256").update(key).digest("hex").slice(0, 16);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) throw new TotpKeyError("totp_key_invalid");
  return { id, key };
}

/**
 * Sealing key: _NEXT when placed, else the current key. Rotation is
 * overlap-first because a Vercel "sensitive" current value can never be
 * read back or copied into _PREVIOUS by CI: place a fresh key as
 * TOTP_SECRET_ENCRYPTION_KEY_NEXT (secret-rotation allowlist), redeploy,
 * and new seals + opportunistic re-seals on successful verify move rows
 * onto it while _CURRENT/_PREVIOUS keep unsealing older rows. Retire
 * _CURRENT only after a key-id census shows zero rows on it.
 */
function currentTotpKey(env: NodeJS.ProcessEnv = process.env): TotpKey {
  const parsed =
    parseTotpKey(env.TOTP_SECRET_ENCRYPTION_KEY_NEXT, env.TOTP_SECRET_ENCRYPTION_KEY_NEXT_ID) ??
    parseTotpKey(env.TOTP_SECRET_ENCRYPTION_KEY, env.TOTP_SECRET_ENCRYPTION_KEY_ID);
  if (!parsed) throw new TotpKeyError("totp_key_missing");
  return parsed;
}

/** Key id new seals will carry (id only, never key material). */
export function totpSealingKeyId(env: NodeJS.ProcessEnv = process.env): string {
  return currentTotpKey(env).id;
}

function totpKeyById(keyId: string | null, env: NodeJS.ProcessEnv = process.env): TotpKey {
  const candidates = [
    parseTotpKey(env.TOTP_SECRET_ENCRYPTION_KEY_NEXT, env.TOTP_SECRET_ENCRYPTION_KEY_NEXT_ID),
    parseTotpKey(env.TOTP_SECRET_ENCRYPTION_KEY, env.TOTP_SECRET_ENCRYPTION_KEY_ID),
    parseTotpKey(env.TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS, env.TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS_ID),
  ].filter((candidate): candidate is TotpKey => candidate !== null);
  if (candidates.length === 0) throw new TotpKeyError("totp_key_missing");
  // Rows sealed before key-id tracking (none should exist) fall back to current.
  const match = keyId ? candidates.find((candidate) => candidate.id === keyId) : candidates[0];
  if (!match) throw new TotpKeyError("totp_key_unavailable");
  return match;
}

/** True when a valid current encryption key is configured. Never exposes it. */
export function isTotpEncryptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    currentTotpKey(env);
    return true;
  } catch {
    return false;
  }
}

export interface SealedTotpSecret {
  secretEncrypted: string;
  secretKeyId: string;
}

export function sealTotpSecret(secret: Buffer, env: NodeJS.ProcessEnv = process.env): SealedTotpSecret {
  const { id, key } = currentTotpKey(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("tradeos-totp-secret:v1", "utf8"));
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
  const tag = cipher.getAuthTag();
  const secretEncrypted = ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
  return { secretEncrypted, secretKeyId: id };
}

export function unsealTotpSecret(
  secretEncrypted: string,
  secretKeyId: string | null,
  env: NodeJS.ProcessEnv = process.env,
): Buffer {
  const { key } = totpKeyById(secretKeyId, env);
  const parts = secretEncrypted.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new TotpKeyError("totp_secret_invalid");
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16) throw new Error("bad shape");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from("tradeos-totp-secret:v1", "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (error) {
    if (error instanceof TotpKeyError) throw error;
    throw new TotpKeyError("totp_secret_invalid");
  }
}

// ---------------------------------------------------------------- recovery codes

export const RECOVERY_CODE_COUNT = 10;

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z2-7]/g, "");
}

export function isRecoveryCodeShape(code: string): boolean {
  return normalizeRecoveryCode(code).length === 16 && !/^\d{6}$/.test(code.trim());
}

export function hashRecoveryCode(code: string): string {
  // SHA-256, same rationale as opaque tokens: 80-bit server-generated values.
  return createHash("sha256").update(normalizeRecoveryCode(code), "utf8").digest("hex");
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes: string[] = [];
  while (codes.length < count) {
    const raw = base32Encode(randomBytes(10)); // 16 chars, 80 bits
    const grouped = raw.replace(/(.{4})(?=.)/g, "$1-");
    if (!codes.includes(grouped)) codes.push(grouped);
  }
  return codes;
}

// ---------------------------------------------------------------- lockout

export const TOTP_MAX_FAILED_ATTEMPTS = 10;
export const TOTP_BASE_LOCKOUT_MS = 15 * 60_000;
export const TOTP_MAX_LOCKOUT_MS = 4 * 60 * 60_000;

/** Doubling within 24h of the previous lockout: 15 -> 30 -> 60 ... cap 4h. */
export function lockoutDurationMs(previousLockoutCount: number, lastLockoutAt: Date | null, now: Date): number {
  const withinWindow = lastLockoutAt !== null && now.getTime() - lastLockoutAt.getTime() < 24 * 60 * 60_000;
  const exponent = withinWindow ? Math.min(previousLockoutCount, 4) : 0;
  return Math.min(TOTP_BASE_LOCKOUT_MS * 2 ** exponent, TOTP_MAX_LOCKOUT_MS);
}

export function hashOpaqueValue(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

// ---------------------------------------------------------------- org policy

export type MfaPolicy = "optional" | "required_privileged" | "required_all";

export function policyAppliesToRole(policy: MfaPolicy, role: string | null | undefined): boolean {
  if (policy === "required_all") return Boolean(role);
  if (policy === "required_privileged") return role === "owner" || role === "admin";
  return false;
}

export function policyGraceEndsAt(
  organization: { mfaPolicy: string; mfaPolicyGraceDays: number; mfaPolicyChangedAt: Date | null } | null,
  membershipCreatedAt: Date | null | undefined,
): Date | null {
  if (!organization || organization.mfaPolicy === "optional" || !organization.mfaPolicyChangedAt) return null;
  const start = Math.max(organization.mfaPolicyChangedAt.getTime(), membershipCreatedAt?.getTime() ?? 0);
  return new Date(start + organization.mfaPolicyGraceDays * 24 * 60 * 60_000);
}
