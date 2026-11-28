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
// Codex P1 + CodeRabbit Critical on PR #1176): a cache read must never
// serve an org entry to a caller the backend has not verified as a member
// of that org. Loads the module in a vm with react's cache() simulated by
// a per-token memo (the request store Next provides) and the memberships
// fetch stubbed, following the pattern in data-cache.test.ts.
type Membership = { orgId: string };

function loadVerifier(stubMemberships: (token: string) => Promise<Membership[]>) {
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
      withSignal: (promise: Promise<unknown>) => promise,
    },
  };
  const load = (specifier: string, importerPath: string): Record<string, unknown> => {
    if (specifier in stubs) return stubs[specifier];
    const resolved = specifier.startsWith("./") ? resolve(dirname(importerPath), specifier) : specifier;
    const path = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
    const source = readFileSync(path, "utf8");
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
    });
    vm.runInContext(outputText, context, { filename: path });
    return moduleExports;
  };
  const verifier = load("./verified-org-access", join(webRoot, "src", "lib", "verified-org-access.ts")) as {
    isVerifiedOrgMember: (token: string, orgId: string) => Promise<boolean>;
    getCachedWorkspaceMemberships: (token: string) => Promise<Membership[]>;
  };
  return { verifier, getMembershipCalls: () => membershipCalls };
}

describe("verified org access (Fluid PR-6 review repair, #1176 P1)", () => {
  it("passes a caller the backend confirms as a member of the token's org", async () => {
    const { verifier, getMembershipCalls } = loadVerifier(async () => [{ orgId: "org-a" }]);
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
    const { verifier } = loadVerifier(async () => [{ orgId: "org-a" }]);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-b"), false);
  });

  it("memoizes the verification per token within a request: one memberships call for many getters", async () => {
    const { verifier, getMembershipCalls } = loadVerifier(async () => [{ orgId: "org-a" }]);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a"), true);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-a"), true);
    assert.equal(await verifier.isVerifiedOrgMember("token-a", "org-b"), false);
    assert.equal(getMembershipCalls(), 1, "layout + every cached getter share one call per request");
    assert.equal(await verifier.isVerifiedOrgMember("token-other", "org-a"), true);
    assert.equal(getMembershipCalls(), 2, "a different token is a different request-scoped entry");
  });
});
