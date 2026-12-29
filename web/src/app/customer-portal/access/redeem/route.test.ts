import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as portalAccess from "../../../../lib/customer-portal-access.ts";
import * as proxyOrigin from "../../../../lib/proxy-origin.ts";

// Bug-class audit Dec 19, 2026, finding 7: the redeem bare catch made a
// backend outage indistinguishable from a bad token. The redirect behavior
// is unchanged; the underlying failure is now logged server-side (never the
// token).

const TOKEN = "t".repeat(48);

const compiled = ts.transpileModule(readFileSync(new URL("./route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadRoute(
  fetchImpl: () => Promise<unknown>,
  requestOverrides: { url?: string; headers?: Record<string, string> } = {},
) {
  const loggedErrors: unknown[][] = [];
  const exports: Record<string, unknown> = {};
  class FakeNextResponse {
    status: number;
    location: string | null;
    headers = new Map<string, string>();
    cookies = { set: () => undefined };
    constructor(status: number, location: string | null = null) {
      this.status = status;
      this.location = location;
    }
    static json(_body: unknown, init?: { status?: number }) {
      return new FakeNextResponse(init?.status ?? 200);
    }
    static redirect(url: URL, status: number) {
      return new FakeNextResponse(status, url.toString());
    }
  }
  vm.runInNewContext(compiled, {
    exports,
    process,
    URL,
    Error,
    SyntaxError,
    fetch: fetchImpl,
    console: { error: (...args: unknown[]) => loggedErrors.push(args) },
    require(specifier: string) {
      if (specifier === "next/server") return { NextResponse: FakeNextResponse };
      if (specifier === "@/lib/customer-portal-access") return portalAccess;
      if (specifier === "@/lib/customer-portal-session") {
        return { CUSTOMER_PORTAL_SESSION_COOKIE: "tradeos_customer_portal_session" };
      }
      if (specifier === "@/lib/proxy-origin") return proxyOrigin;
      throw new Error("Unexpected redeem route dependency: " + specifier);
    },
  });
  const POST = exports.POST as (request: unknown) => Promise<{ status: number; location: string | null }>;
  const request = {
    method: "POST",
    url: requestOverrides.url ?? "https://tradeos.example/customer-portal/access/redeem",
    headers: { get: (name: string) => requestOverrides.headers?.[name] ?? null },
    cookies: { get: () => ({ value: TOKEN }) },
  };
  return { loggedErrors, post: () => POST(request) };
}

test("backend exchange failure still redirects to access-error and logs without the token", async () => {
  const { loggedErrors, post } = loadRoute(async () => {
    throw new Error("synthetic backend outage");
  });
  const result = await post();
  assert.equal(result.status, 303);
  assert.match(result.location ?? "", /\/customer-portal\/access-error$/);
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0][0], "customer-portal redeem: backend exchange failed");
  const context = loggedErrors[0][1] as Record<string, unknown>;
  assert.equal(context.errorMessage, "synthetic backend outage");
  assert.equal(JSON.stringify(loggedErrors).includes(TOKEN), false);
});

test("backend 5xx still redirects to access-error and logs the status", async () => {
  const { loggedErrors, post } = loadRoute(async () => ({ ok: false, status: 503 }));
  const result = await post();
  assert.equal(result.status, 303);
  assert.match(result.location ?? "", /\/customer-portal\/access-error$/);
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0][0], "customer-portal redeem: backend exchange failed");
  const context = loggedErrors[0][1] as Record<string, unknown>;
  assert.equal(context.status, 503);
});

test("malformed backend JSON logs no response-body excerpt", async () => {
  const { loggedErrors, post } = loadRoute(async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError('Unexpected token in JSON: {"sessionToken":"excerpt-must-not-log"}');
    },
  }));
  const result = await post();
  assert.equal(result.status, 303);
  assert.match(result.location ?? "", /\/customer-portal\/access-error$/);
  assert.equal(loggedErrors.length, 1);
  const context = loggedErrors[0][1] as Record<string, unknown>;
  assert.equal(context.errorName, "SyntaxError");
  assert.equal(JSON.stringify(loggedErrors).includes("excerpt-must-not-log"), false);
});

// Tier 1 item 7 (Dec 29 2026): behind Render's edge request.url is
// https://localhost:<port>, so the redemption 303 sent customers to their
// own machine. The redirect must target the configured/trusted public
// origin, and fail closed without consuming the token when none exists.
async function withEnv(env: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const renderRedeemUrl = "https://localhost:10000/customer-portal/access/redeem";
const renderOrigin = "https://tradeos-staging-ja6g.onrender.com";

test("redemption redirect targets APP_BASE_URL, not localhost, behind the Render edge", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: renderOrigin, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: "1" },
    async () => {
      const { post } = loadRoute(async () => ({ ok: false, status: 400 }), { url: renderRedeemUrl });
      const result = await post();
      assert.equal(result.status, 303);
      assert.equal(result.location, `${renderOrigin}/customer-portal/access-error`);
    },
  );
});

test("redemption redirect targets the trusted forwarded origin when APP_BASE_URL is unset", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: undefined, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: "1" },
    async () => {
      const { post } = loadRoute(async () => ({ ok: false, status: 400 }), {
        url: renderRedeemUrl,
        headers: { "x-forwarded-host": "tradeos-staging-ja6g.onrender.com", "x-forwarded-proto": "https" },
      });
      const result = await post();
      assert.equal(result.status, 303);
      assert.equal(result.location, `${renderOrigin}/customer-portal/access-error`);
    },
  );
});

test("redemption fails closed without a trusted public origin and does not consume the token", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: undefined, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: undefined },
    async () => {
      let fetchCalls = 0;
      const { loggedErrors, post } = loadRoute(
        async () => {
          fetchCalls += 1;
          return { ok: false, status: 400 };
        },
        {
          url: renderRedeemUrl,
          // Spoofed forwarded host without TRUST_PROXY must not be honored.
          headers: { "x-forwarded-host": "evil.example.com", "x-forwarded-proto": "https" },
        },
      );
      const result = await post();
      assert.equal(result.status, 500);
      assert.equal(result.location, null);
      assert.equal(fetchCalls, 0);
      assert.equal(JSON.stringify(loggedErrors).includes(TOKEN), false);
    },
  );
});
