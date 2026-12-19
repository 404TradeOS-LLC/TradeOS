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

function loadRoute(fetchImpl: () => Promise<unknown>) {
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
    url: "https://tradeos.example/customer-portal/access/redeem",
    headers: { get: () => null },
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
