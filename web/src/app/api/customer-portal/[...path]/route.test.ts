import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as portalProxy from "../../../../lib/customer-portal-proxy.ts";
import { shouldRejectProxyMutation } from "../../../../lib/proxy-origin.ts";
import { buildProxyPath } from "../../../../lib/proxy-path.ts";

// Behavioral coverage for the S055 repair: POST through the portal
// catch-all forwards only the four backend portal-session mutations (incl. S103 invoice pay)
// (proposal accept/decline, contract sign) with the JSON body and the
// server-side portal-session header, behind the same-origin mutation
// guard. Every other POST stays 405 (S068/S069 certified negatives),
// cross-origin mutations 403, and a missing portal session 401 — the
// backend's customer/tenant scoping is never bypassed or weakened.
// Loads the route the same way the staff-proxy route tests do
// (transpile + vm with the session/proxy deps stubbed).

const ID = "123e4567-e89b-12d3-a456-426614174000";
const ORIGIN = "https://tradeos.example";

interface UpstreamCall {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

async function loadRoute(options: { sessionToken?: string | null; upstreamStatus?: number } = {}) {
  const source = await readFile(new URL("./route.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const calls: UpstreamCall[] = [];
  vm.runInNewContext(compiled, {
    exports,
    Response,
    Headers,
    URL,
    process,
    fetch: async (url: string, init: UpstreamCall = {}) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      return new Response(JSON.stringify({ status: "accepted" }), {
        status: options.upstreamStatus ?? 200,
        headers: { "content-type": "application/json" },
      });
    },
    require(specifier: string) {
      if (specifier === "@/lib/customer-portal-session") {
        return {
          getCustomerPortalSessionToken: async () =>
            options.sessionToken === undefined ? "portal-session-value" : options.sessionToken,
        };
      }
      if (specifier === "@/lib/customer-portal-proxy") return portalProxy;
      if (specifier === "@/lib/proxy-origin") return { shouldRejectProxyMutation };
      if (specifier === "@/lib/proxy-path") return { buildProxyPath };
      if (specifier === "next/server") return {};
      throw new Error("Unexpected customer-portal route dependency: " + specifier);
    },
  });
  const POST = exports.POST as (
    request: unknown,
    context: { params: Promise<{ path: string[] }> },
  ) => Promise<Response>;
  const post = (path: string[], init: { headers?: Record<string, string>; body?: string } = {}) =>
    POST(
      {
        method: "POST",
        url: `${ORIGIN}/api/customer-portal/${path.join("/")}`,
        headers: new Headers(init.headers ?? { origin: ORIGIN }),
        signal: undefined,
        text: async () => init.body ?? "{}",
      },
      { params: Promise.resolve({ path }) },
    );
  return { calls, post };
}

test("forwards an allowlisted accept with body, session header, and stamped attribution", async () => {
  const { calls, post } = await loadRoute();
  const result = await post(["proposals", ID, "accept"], {
    headers: { origin: ORIGIN, "x-forwarded-for": "198.51.100.7, 10.0.0.1", "user-agent": "evidence-browser" },
    body: JSON.stringify({ signerName: "Synthetic Customer", signatureIpReported: "203.0.113.99" }),
  });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]?.url.endsWith(`/api/v1/customer-portal/proposals/${ID}/accept`));
  assert.equal(calls[0]?.method, "POST");
  assert.equal(calls[0]?.headers?.["x-tradeos-portal-session"], "portal-session-value");
  assert.equal(calls[0]?.headers?.["Content-Type"], "application/json");
  const forwarded = JSON.parse(calls[0]?.body ?? "{}") as Record<string, string>;
  assert.equal(forwarded.signerName, "Synthetic Customer");
  assert.equal(forwarded.signatureIpReported, "198.51.100.7");
  assert.equal(forwarded.signatureUserAgentReported, "evidence-browser");
  assert.equal(result.headers.get("cache-control"), "private, no-store, max-age=0");
});

test("forwards contract sign and proposal decline; backend refusals pass through", async () => {
  const { calls, post } = await loadRoute({ upstreamStatus: 409 });
  const sign = await post(["contracts", ID, "sign"], { body: JSON.stringify({ signerName: "Synthetic" }) });
  assert.equal(sign.status, 409);
  const decline = await post(["proposals", ID, "decline"], { body: JSON.stringify({ reason: "later" }) });
  assert.equal(decline.status, 409);
  assert.equal(calls.length, 2);
  assert.ok(calls[0]?.url.endsWith(`/api/v1/customer-portal/contracts/${ID}/sign`));
  assert.ok(calls[1]?.url.endsWith(`/api/v1/customer-portal/proposals/${ID}/decline`));
});

test("non-allowlisted POSTs stay 405 and never reach the backend (S068/S069 negatives)", async () => {
  const { calls, post } = await loadRoute();
  for (const path of [
    ["change-orders", ID, "approve"],
    ["projects", ID, "closeout", "document"],
    ["redeem"],
    ["access-tokens"],
    ["access-tokens", ID, "revoke"],
    ["contracts", ID, "void"],
  ]) {
    const result = await post(path);
    assert.equal(result.status, 405, `POST /${path.join("/")} must stay 405`);
  }
  assert.equal(calls.length, 0);
});

test("cross-origin and missing-origin mutations are rejected before forwarding", async () => {
  const { calls, post } = await loadRoute();
  const crossOrigin = await post(["contracts", ID, "sign"], {
    headers: { origin: "https://evil.example" },
  });
  assert.equal(crossOrigin.status, 403);
  const missingOrigin = await post(["contracts", ID, "sign"], { headers: {} });
  assert.equal(missingOrigin.status, 403);
  assert.equal(calls.length, 0);
});

test("a missing portal session is 401 and never reaches the backend", async () => {
  const { calls, post } = await loadRoute({ sessionToken: null });
  const result = await post(["proposals", ID, "accept"]);
  assert.equal(result.status, 401);
  assert.equal(calls.length, 0);
});

test("a non-JSON-object body is 400 and never reaches the backend", async () => {
  const { calls, post } = await loadRoute();
  const result = await post(["contracts", ID, "sign"], { body: "not json" });
  assert.equal(result.status, 400);
  assert.equal(calls.length, 0);
});
