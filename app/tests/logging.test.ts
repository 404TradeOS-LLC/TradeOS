import { errorLogFields, logError, logInfo, sanitizeLogMeta } from "../backend/logging";

describe("structured logging safety", () => {
  afterEach(() => jest.restoreAllMocks());

  it("redacts credential, token, cookie, body, and database fields recursively", () => {
    expect(
      sanitizeLogMeta({
        requestId: "req-1",
        authorization: "Bearer secret-token",
        nested: { refreshToken: "refresh-secret", body: { customerName: "Synthetic" } },
        safe: "Bearer visible-token",
      }),
    ).toEqual({
      requestId: "req-1",
      authorization: "[REDACTED]",
        nested: { refreshToken: "[REDACTED]", body: "[REDACTED]" },
        safe: "Bearer [REDACTED]",
      });
  });

  it("redacts sensitive query parameters in URLs and messages", () => {
    expect(sanitizeLogMeta({ url: "/invite?token=invite-secret&orgId=org-1", message: "See ?code=visible" })).toEqual({
      url: "/invite?token=[REDACTED]&orgId=org-1",
      message: "See ?code=[REDACTED]",
    });
  });

  it("redacts connection strings and sensitive KEY=value pairs inside error messages", () => {
    const fields = errorLogFields(new Error("connect failed DATABASE_URL=postgres://user:pass@host:5432/db token=abc123 Bearer xyz789"));
    const serialized = JSON.stringify(sanitizeLogMeta({ ...fields }));
    expect(serialized).not.toContain("pass@host");
    expect(serialized).not.toContain("abc123");
    expect(serialized).not.toContain("xyz789");
    expect(serialized).toContain("connect failed");
    expect(fields.errorClass).toBe("Error");
  });

  it("redacts quoted sensitive assignment values in error messages", () => {
    const fields = errorLogFields(new Error(`auth failed token="quoted-secret" password='single-secret' api_key="key with spaces"`));
    const serialized = JSON.stringify(sanitizeLogMeta({ ...fields }));
    expect(serialized).not.toContain("quoted-secret");
    expect(serialized).not.toContain("single-secret");
    expect(serialized).not.toContain("key with spaces");
    expect(serialized).toContain("auth failed");
  });

  it("keeps query/fragment text that merely looks like URL userinfo intact", () => {
    expect(sanitizeLogMeta({ url: "https://host.example/path?next=user:pass@example.com" })).toEqual({
      url: "https://host.example/path?next=user:pass@example.com",
    });
    expect(sanitizeLogMeta({ url: "https://user:pass@host.example/path" })).toEqual({
      url: "https://[REDACTED]@host.example/path",
    });
  });

  it("redacts a credential straddling the truncation bound", () => {
    const credential = "S".repeat(22);
    const message = `${"x".repeat(970)} token="${credential}"`;
    expect(message.length).toBe(1_001);
    const fields = errorLogFields(new Error(message));
    expect(JSON.stringify(fields)).not.toContain(credential);
  });

  it("never throws on unserializable or hostile error values", () => {
    expect(errorLogFields(Object.create(null))).toEqual({ errorClass: "unknown", error: "[unserializable error]" });
    expect(errorLogFields({ toString: null })).toEqual({ errorClass: "unknown", error: "[unserializable error]" });
    const hostile = new Error("boom");
    Object.defineProperty(hostile, "message", { get() { throw new Error("getter"); } });
    expect(errorLogFields(hostile)).toEqual({ errorClass: "unknown", error: "[unserializable error]" });
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => logError("hostile.meta", { value: 10n as unknown as string })).not.toThrow();
    expect(error.mock.calls[0]?.[0]).toContain("logSerializationFailed");
  });

  it("bounds error message and stack length in log fields", () => {
    const err = new Error("x".repeat(5_000));
    const fields = errorLogFields(err);
    expect(typeof fields.error).toBe("object");
    if (typeof fields.error === "object") {
      expect(fields.error.message.length).toBeLessThanOrEqual(1_000);
      expect((fields.error.stack ?? "").length).toBeLessThanOrEqual(4_000);
    }
  });

  it("does not emit sensitive values through logInfo or logError", () => {
    const info = jest.spyOn(console, "log").mockImplementation(() => undefined);
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);

    logInfo("request.completed", { apiKey: "secret", requestId: "req-2" });
    logError("request.failed", { cookie: "session-secret", requestId: "req-2" });

    expect(info.mock.calls[0]?.[0]).not.toContain("secret");
    expect(error.mock.calls[0]?.[0]).not.toContain("session-secret");
    expect(info.mock.calls[0]?.[0]).toContain('"requestId":"req-2"');
  });
});
