import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..", "..");

// Behavioral tests for verified-org-access.ts (Fluid PR-6 review repair,
// Codex P1 + CodeRabbit Critical on PR #1176, plus the CodeRabbit Major
// permission-gate and verification-timeout repairs): a cache read must never
// serve an org entry to a caller the backend has not verified as a member
// of that org, and a permission-gated read must never serve a member whose
// role lacks that permission. Loads the module in a vm with react's cache()
// simulated by a per-token memo (the request store Next provides) and the
// memberships fetch stubbed, following the pattern in data-cache.test.ts.
type Membership = { orgId: string; role: string };

function loadVerifier(
  stubMemberships: (token: string) => Promise<Membership[]>,
  options?: { verifyTimeoutMs?: number },
) {
  let membershipCalls = 0;
  const cacheStore = new Map<string, unknown>();
  const stubs: Record<string, Record<string, unknown>> = {
    "server-only": {},
    react: {
      cache: (fn: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
        const key = JSON.stringify(args);
        if (!cacheStore.has(key)) cacheStore.set(key, fn(...args));
        return cacheStore.get(key);
      },
    },
    "@/lib/api": {
      getWorkspaceMemberships: async (token: string) => {
        membershipCalls++;
        return stubMemberships(token);
      },
    },
    "@/lib/cached-org-reads": {
      // Faithful copy of the real withSignal race (cached-org-reads.ts):
      // the signal only bounds the caller's wait; the shared promise is
      // never aborted, so a timeout cannot poison the request-scoped fetch.
      withSignal: (promise: Promise<unknown>, signal?: AbortSignal) => {
        if (!signal) return promise;
        return Promise.race([
          promise,
          new Promise((_, reject) => {
            if (signal.aborted) {
              reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
              return;
            }
            signal.addEventListener(
              "abort",
              () => reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError")),
              { once: true },
            );
          }),
        ]);
      },
    },
  };
  // AbortSignal.timeout drives the verification bound. By default the real
  // signal is injected (5 s in production); a test can shrink it so a
  // hanging memberships fetch fails fast instead of waiting out the bound.
  const abortSignal =
    options?.verifyTimeoutMs === undefined
      ? AbortSignal
      : {
          timeout: () => {
            const controller = new AbortController();
            setTimeout(() => controller.abort(), options.verifyTimeoutMs);
            return controller.signal;
          },
        };
  const loadSource = (source: string, path: string): Record<string, unknown> => {
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    const moduleExports: Record<string, unknown> = {};
    const localRequire = (dep: string) => load(dep, path);
    const context = vm.createContext({
      require: localRequire,
      module: { exports: moduleExports },
      exports: moduleExports,
      console,
      process,
      Buffer,
      setTimeout,
      clearTimeout,
      AbortSignal: abortSignal,
    });
    vm.runInContext(outputText, context, { filename: path });
    return moduleExports;
  };
  const load = (specifier: string, importerPath: string): Record<string, unknown> => {
    if (specifier in stubs) return stubs[specifier];
    if (specifier === "@/domain") {
      // Load the real canonical role/permission table, not a copy of it —
      // the permission gate must be tested against the same table the
      // backend enforces.
      const path = resolve(webRoot, "..", "app", "domain", "contracts.ts");
      return loadSource(readFileSync(path, "utf8"), path);
    }
    const resolved = specifier.startsWith("./") ? resolve(dirname(importerPath), specifier) : specifier;
    const path = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
    return loadSource(readFileSync(path, "utf8"), path);
  };
  const verifier = load("./verified-org-access", join(webRoot, "src", "lib", "verified-org-access.ts")) as {
    isVerifiedOrgMember: (token: string, orgId: string, requiredPermission?: string) => Promise<boolean>;
    getCachedWorkspaceMemberships: (token: string) => Promise<Membership[]>;
  };
  return { verifier, getMembershipCalls: () => membershipCalls };
}

describe("verified org access (Fluid PR-6 review repair, #1176 P1)", () => {
  it("passes a caller the backend confirms as a member of the token's org", async () => {
    const { verifier, getMembershipCalls } = loadVerifier(async () => [{ orgId: "org-a", role: "owner" }]);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a"), true);
    assert.equal(getMembershipCalls(), 1, "one backend memberships call verifies the request");
  });

  it("fails closed when the memberships lookup rejects — a forged token never reaches a cache hit", async () => {
    const { verifier, getMembershipCalls } = loadVerifier(async () => {
      throw new Error("401 Unauthorized");
    });
    // A forged cookie (another org's orgId, future exp) passes decode +
    // expiry, but the backend rejects the token: verification must fail
    // so the getter falls back to the uncached fetch, where the backend
    // 401s exactly as before change 2.5.
    assert.equal(await verifier.isVerifiedOrgMember("forged-token", "org-victim"), false);
    assert.equal(getMembershipCalls(), 1);
    await assert.rejects(verifier.getCachedWorkspaceMemberships("forged-token"));
  });

  it("fails closed when the token's org is not among the caller's memberships", async () => {
    const { verifier } = loadVerifier(async () => [{ orgId: "org-a", role: "owner" }]);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-b"), false);
  });

  it("memoizes the verification per token within a request: one memberships call for many getters", async () => {
    const { verifier, getMembershipCalls } = loadVerifier(async () => [{ orgId: "org-a", role: "owner" }]);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a"), true);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a"), true);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-b"), false);
    assert.equal(getMembershipCalls(), 1, "layout + every cached getter share one call per request");
    assert.equal(await verifier.isVerifiedOrgMember("token-other", "org-a"), true);
    assert.equal(getMembershipCalls(), 2, "a different token is a different request-scoped entry");
  });

  it("denies a cached read when the member's role lacks the required permission (CodeRabbit Major, #1176)", async () => {
    // A viewer is a member of the org but holds no costbook.read — the
    // backend 403s the same request uncached, so the cache must not serve
    // the warm labor-rate list (hourly cost + bill rate) to them.
    const { verifier } = loadVerifier(async () => [{ orgId: "org-a", role: "viewer" }]);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a", "costbook.read"), false);
    // Membership alone still passes when no permission is required — the
    // Brand Studio and Knowledge getters require nothing beyond membership.
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a"), true);
  });

  it("passes a member whose role holds the required permission", async () => {
    const { verifier: technician } = loadVerifier(async () => [{ orgId: "org-a", role: "technician" }]);
    assert.equal(await technician.isVerifiedOrgMember("token-a", "org-a", "costbook.read"), true);
    const { verifier: owner } = loadVerifier(async () => [{ orgId: "org-a", role: "owner" }]);
    assert.equal(await owner.isVerifiedOrgMember("token-a", "org-a", "costbook.read"), true);
  });

  it("fails closed when the memberships lookup hangs: the verification wait is bounded (CodeRabbit Major, #1176)", async () => {
    // The lookup never settles; with a 10 ms test bound the verification
    // must return false quickly instead of pinning the getter.
    const { verifier, getMembershipCalls } = loadVerifier(() => new Promise<Membership[]>(() => {}), {
      verifyTimeoutMs: 10,
    });
    const started = Date.now();
    assert.equal(await verifier.isVerifiedOrgMember("hanging-token", "org-a"), false);
    assert.ok(Date.now() - started < 2000, "the bounded wait returns well inside the 5 s production bound");
    assert.equal(getMembershipCalls(), 1, "the shared fetch was started once");
    // A second verification reuses the same in-flight shared fetch — the
    // timeout bounded only the caller's wait and never aborted it.
    assert.equal(await verifier.isVerifiedOrgMember("hanging-token", "org-a"), false);
    assert.equal(getMembershipCalls(), 1, "the timeout did not abort or restart the shared fetch");
  });
});
