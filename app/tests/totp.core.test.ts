import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  generateRecoveryCodes,
  hashRecoveryCode,
  hotp,
  isRecoveryCodeShape,
  isTotpEncryptionConfigured,
  lockoutDurationMs,
  normalizeRecoveryCode,
  policyAppliesToRole,
  policyGraceEndsAt,
  sealTotpSecret,
  totpCodeAt,
  totpSealingKeyId,
  TotpKeyError,
  unsealTotpSecret,
  verifyTotpCode,
} from "../modules/auth/totp";

// RFC 4226 Appendix D / RFC 6238 Appendix B test secret (ASCII).
const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("TOTP core (RFC 4226/6238)", () => {
  it("matches RFC 4226 HOTP vectors", () => {
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expected.forEach((code, counter) => {
      expect(hotp(RFC_SECRET, counter)).toBe(code);
    });
  });

  it("matches RFC 6238 SHA1 vectors (8-digit truncated to 6)", () => {
    // RFC 6238 Appendix B, SHA1 column, T=59 -> 94287082, T=1111111109 -> 07081804
    expect(totpCodeAt(RFC_SECRET, 59_000)).toBe("287082");
    expect(totpCodeAt(RFC_SECRET, 1_111_111_109_000)).toBe("081804");
  });

  it("verifies within ±1 step and rejects ±2", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30_000);
    expect(verifyTotpCode(RFC_SECRET, hotp(RFC_SECRET, step), now)).toBe(step);
    expect(verifyTotpCode(RFC_SECRET, hotp(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(verifyTotpCode(RFC_SECRET, hotp(RFC_SECRET, step + 1), now)).toBe(step + 1);
    expect(verifyTotpCode(RFC_SECRET, hotp(RFC_SECRET, step - 2), now)).toBeNull();
    expect(verifyTotpCode(RFC_SECRET, hotp(RFC_SECRET, step + 2), now)).toBeNull();
    expect(verifyTotpCode(RFC_SECRET, "abcdef", now)).toBeNull();
    expect(verifyTotpCode(RFC_SECRET, "12345", now)).toBeNull();
  });

  it("round-trips base32", () => {
    const secret = Buffer.from("12345678901234567890", "ascii");
    expect(base32Encode(secret)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(base32Encode(secret))).toEqual(secret);
    expect(base32Decode("gezd gnbv-gy3t qojq")).toEqual(Buffer.from("1234567890", "ascii"));
  });

  it("builds an otpauth URI with issuer/algorithm/digits/period", () => {
    const uri = buildOtpauthUri("owner@example.com", RFC_SECRET);
    expect(uri.startsWith("otpauth://totp/TradeOS%3Aowner%40example.com?")).toBe(true);
    expect(uri).toContain("issuer=TradeOS");
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });
});

describe("TOTP secret box", () => {
  const keyA = Buffer.alloc(32, 11).toString("base64");
  const keyB = Buffer.alloc(32, 22).toString("base64");

  it("seals and unseals under the dedicated key", () => {
    const env = { TOTP_SECRET_ENCRYPTION_KEY: keyA } as NodeJS.ProcessEnv;
    const sealed = sealTotpSecret(RFC_SECRET, env);
    expect(sealed.secretEncrypted).not.toContain(base32Encode(RFC_SECRET));
    expect(unsealTotpSecret(sealed.secretEncrypted, sealed.secretKeyId, env)).toEqual(RFC_SECRET);
  });

  it("supports _PREVIOUS rotation and fails closed without a key", () => {
    const sealed = sealTotpSecret(RFC_SECRET, { TOTP_SECRET_ENCRYPTION_KEY: keyA } as NodeJS.ProcessEnv);
    const rotated = {
      TOTP_SECRET_ENCRYPTION_KEY: keyB,
      TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS: keyA,
    } as NodeJS.ProcessEnv;
    expect(unsealTotpSecret(sealed.secretEncrypted, sealed.secretKeyId, rotated)).toEqual(RFC_SECRET);
    expect(() => sealTotpSecret(RFC_SECRET, {} as NodeJS.ProcessEnv)).toThrow(TotpKeyError);
    expect(isTotpEncryptionConfigured({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isTotpEncryptionConfigured({ TOTP_SECRET_ENCRYPTION_KEY: "junk" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isTotpEncryptionConfigured({ TOTP_SECRET_ENCRYPTION_KEY: keyA } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("_NEXT overlap rotation: seals move to _NEXT, old rows still unseal", () => {
    const oldSealed = sealTotpSecret(RFC_SECRET, { TOTP_SECRET_ENCRYPTION_KEY: keyA } as NodeJS.ProcessEnv);
    const overlap = {
      TOTP_SECRET_ENCRYPTION_KEY: keyA,
      TOTP_SECRET_ENCRYPTION_KEY_NEXT: keyB,
    } as NodeJS.ProcessEnv;
    const newSealed = sealTotpSecret(RFC_SECRET, overlap);
    expect(newSealed.secretKeyId).not.toBe(oldSealed.secretKeyId);
    expect(totpSealingKeyId(overlap)).toBe(newSealed.secretKeyId);
    // Both generations unseal during overlap; after _CURRENT retires,
    // re-sealed rows (on _NEXT) still unseal, un-migrated rows fail closed.
    expect(unsealTotpSecret(oldSealed.secretEncrypted, oldSealed.secretKeyId, overlap)).toEqual(RFC_SECRET);
    const retired = { TOTP_SECRET_ENCRYPTION_KEY_NEXT: keyB } as NodeJS.ProcessEnv;
    expect(unsealTotpSecret(newSealed.secretEncrypted, newSealed.secretKeyId, retired)).toEqual(RFC_SECRET);
    expect(() => unsealTotpSecret(oldSealed.secretEncrypted, oldSealed.secretKeyId, retired)).toThrow(TotpKeyError);
    expect(isTotpEncryptionConfigured(retired)).toBe(true);
  });

  it("rejects tampered ciphertext", () => {
    const env = { TOTP_SECRET_ENCRYPTION_KEY: keyA } as NodeJS.ProcessEnv;
    const sealed = sealTotpSecret(RFC_SECRET, env);
    const parts = sealed.secretEncrypted.split(".");
    parts[3] = Buffer.alloc(20, 9).toString("base64url");
    expect(() => unsealTotpSecret(parts.join("."), sealed.secretKeyId, env)).toThrow(TotpKeyError);
  });
});

describe("recovery codes", () => {
  it("generates 10 unique grouped 16-char codes, hashed normalized", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
      expect(isRecoveryCodeShape(code)).toBe(true);
      expect(hashRecoveryCode(code)).toBe(hashRecoveryCode(normalizeRecoveryCode(code).toLowerCase()));
      expect(hashRecoveryCode(code)).not.toContain(normalizeRecoveryCode(code));
    }
    expect(isRecoveryCodeShape("123456")).toBe(false);
  });
});

describe("lockout + policy helpers", () => {
  it("doubles lockout within 24h, caps at 4h, resets after", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    expect(lockoutDurationMs(0, null, now)).toBe(15 * 60_000);
    expect(lockoutDurationMs(1, new Date(now.getTime() - 60_000), now)).toBe(30 * 60_000);
    expect(lockoutDurationMs(2, new Date(now.getTime() - 60_000), now)).toBe(60 * 60_000);
    expect(lockoutDurationMs(9, new Date(now.getTime() - 60_000), now)).toBe(4 * 60 * 60_000);
    expect(lockoutDurationMs(3, new Date(now.getTime() - 25 * 60 * 60_000), now)).toBe(15 * 60_000);
  });

  it("applies required_privileged to owner/admin only", () => {
    expect(policyAppliesToRole("optional", "owner")).toBe(false);
    expect(policyAppliesToRole("required_privileged", "owner")).toBe(true);
    expect(policyAppliesToRole("required_privileged", "admin")).toBe(true);
    expect(policyAppliesToRole("required_privileged", "technician")).toBe(false);
    expect(policyAppliesToRole("required_all", "technician")).toBe(true);
  });

  it("grace starts at the later of policy change and membership grant", () => {
    const org = {
      mfaPolicy: "required_privileged",
      mfaPolicyGraceDays: 14,
      mfaPolicyChangedAt: new Date("2026-12-01T00:00:00Z"),
    };
    expect(policyGraceEndsAt(org, new Date("2026-11-01T00:00:00Z"))?.toISOString()).toBe(
      "2026-12-15T00:00:00.000Z",
    );
    expect(policyGraceEndsAt(org, new Date("2026-12-10T00:00:00Z"))?.toISOString()).toBe(
      "2026-12-24T00:00:00.000Z",
    );
    expect(policyGraceEndsAt({ ...org, mfaPolicy: "optional" }, null)).toBeNull();
  });
});
