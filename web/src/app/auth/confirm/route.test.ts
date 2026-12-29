import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as proxyOrigin from "../../../lib/proxy-origin.ts";

// Sibling of Tier 1 item 7 (Dec 29 2026, portal redemption #1743): behind
// Render's edge request.url is https://localhost:<port>, so the password
// recovery confirm redirects (success and invalid-link alike) sent the
// user to their own machine. The redirect must target the
// configured/trusted public origin, and fail closed without consuming the
// single-use recovery code/token when none exists.

const compiled = ts.transpileModule(readFileSync(new URL("./route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

type Verification =
  | { ok: true; userId: string }
  | { ok: false; stage: string; message?: string };

function loadRoute(
  verification: Verification,
  requestOverrides: { url?: string; headers?: Record<string, string> } = {},
) {
  const loggedErrors: unknown[][] = [];
  const cookieWrites: Array<{ name: string; value: string }> = [];
  let verifyCalls = 0;
  let supabaseClients = 0;
  const exports: Record<string, unknown> = {};
  class FakeNextResponse {
    status: number;
    location: string | null;
    headers = new Map<string, string>();
    cookies = {
      set: (name: string, value: string) => {
        cookieWrites.push({ name, value });
      },
    };
    constructor(status: number, location: string | null = null) {
      this.status = status;
      this.location = location;
      if (location) this.headers.set("location", location);
    }
    static json(_body: unknown, init?: { status?: number }) {
      return new FakeNextResponse(init?.status ?? 200);
    }
    static redirect(url: URL, status = 307) {
      return new FakeNextResponse(status, url.toString());
    }
  }
  vm.runInNewContext(compiled, {
    exports,
    process,
    URL,
    console: { error: (...args: unknown[]) => loggedErrors.push(args) },
    require(specifier: string) {
      if (specifier === "next/server") return { NextResponse: FakeNextResponse };
      if (specifier === "@supabase/ssr") {
        return {
          createServerClient: () => {
            supabaseClients += 1;
            return {};
          },
        };
      }
      if (specifier === "./recovery-core") {
        return {
          verifyRecoveryIdentity: async () => {
            verifyCalls += 1;
            return verification;
          },
        };
      }
      if (specifier === "@/lib/proxy-origin") return proxyOrigin;
      throw new Error("Unexpected auth confirm route dependency: " + specifier);
    },
  });
  const GET = exports.GET as (request: unknown) => Promise<{
    status: number;
    location: string | null;
    headers: Map<string, string>;
  }>;
  const request = {
    url:
      requestOverrides.url ??
      "https://tradeos.example/auth/confirm?code=recovery-code&next=/reset-password",
    headers: { get: (name: string) => requestOverrides.headers?.[name] ?? null },
    cookies: { getAll: () => [], set: () => undefined },
  };
  return {
    cookieWrites,
    loggedErrors,
    get: () => GET(request),
    verifyCalls: () => verifyCalls,
    supabaseClients: () => supabaseClients,
  };
}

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

const renderConfirmUrl =
  "https://localhost:10000/auth/confirm?code=recovery-code&next=/reset-password";
const renderOrigin = "https://tradeos-staging-ja6g.onrender.com";
const verified: Verification = { ok: true, userId: "11111111-1111-4111-8111-111111111111" };

test("recovery success redirect targets APP_BASE_URL, not localhost, behind the Render edge", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: renderOrigin, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: "1" },
    async () => {
      const route = loadRoute(verified, { url: renderConfirmUrl });
      const result = await route.get();
      assert.equal(result.location, `${renderOrigin}/reset-password`);
      assert.equal(route.verifyCalls(), 1);
      assert.deepEqual(route.cookieWrites, [
        { name: "tradeos-recovery", value: "11111111-1111-4111-8111-111111111111" },
      ]);
    },
  );
});

test("recovery redirect targets the trusted forwarded origin when APP_BASE_URL is unset", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: undefined, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: "1" },
    async () => {
      const route = loadRoute(verified, {
        url: renderConfirmUrl,
        headers: { "x-forwarded-host": "tradeos-staging-ja6g.onrender.com", "x-forwarded-proto": "https" },
      });
      const result = await route.get();
      assert.equal(result.location, `${renderOrigin}/reset-password`);
    },
  );
});

test("invalid-link redirect also targets the public origin, not localhost", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: renderOrigin, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: "1" },
    async () => {
      const route = loadRoute(
        { ok: false, stage: "exchange", message: "expired" },
        { url: renderConfirmUrl },
      );
      const result = await route.get();
      assert.equal(result.location, `${renderOrigin}/reset-password?error=invalid-link`);
    },
  );
});

test("confirm fails closed without a trusted public origin and does not consume the recovery code", async () => {
  await withEnv(
    { NODE_ENV: "production", APP_BASE_URL: undefined, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: undefined },
    async () => {
      const route = loadRoute(verified, {
        url: renderConfirmUrl,
        // Spoofed forwarded host without TRUST_PROXY must not be honored.
        headers: { "x-forwarded-host": "evil.example.com", "x-forwarded-proto": "https" },
      });
      const result = await route.get();
      assert.equal(result.status, 500);
      assert.equal(result.location, null);
      assert.equal(route.verifyCalls(), 0);
      assert.equal(route.supabaseClients(), 0);
      assert.equal(JSON.stringify(route.loggedErrors).includes("recovery-code"), false);
    },
  );
});

test("local development redirect still uses the request origin", async () => {
  await withEnv(
    { NODE_ENV: "development", APP_BASE_URL: undefined, NEXT_PUBLIC_APP_URL: undefined, TRUST_PROXY: undefined },
    async () => {
      const route = loadRoute(verified, {
        url: "http://localhost:3000/auth/confirm?code=recovery-code&next=/reset-password",
      });
      const result = await route.get();
      assert.equal(result.location, "http://localhost:3000/reset-password");
    },
  );
});
