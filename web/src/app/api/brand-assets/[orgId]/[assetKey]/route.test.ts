import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as settingsAssetUpload from "../../../../../lib/settingsAssetUpload.ts";

// Suite B app-layer companion: foreign-org / unauthenticated calls to the
// brand-assets proxy must 401/404 before any service-role Storage touch.
// (Behavioral companion to the source-order assertions in
// web/src/lib/settingsAssetUpload.test.ts.)

const ORG = "11111111-1111-4111-8111-111111111111";
const FOREIGN_ORG = "99999999-9999-4999-8999-999999999999";
const OBJECT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const storagePath = `organizations/${ORG}/brand-assets/logoUrl-${OBJECT}`;

async function loadRoute(input: {
  token: string | null;
  sessionOrgId?: string;
  record?: Record<string, unknown> | null;
}) {
  const source = await readFile(new URL("./route.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls: string[] = [];
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(compiled, {
    exports, Response, Request, Blob, encodeURIComponent,
    console: { error: () => {} },
    require(specifier: string) {
      if (specifier === "@/lib/settingsAssetUpload") return settingsAssetUpload;
      if (specifier === "@/lib/session") return { getSessionToken: async () => input.token };
      if (specifier === "@/lib/api") return {
        getOrganizationSettings: async () => {
          calls.push("api:getOrganizationSettings");
          return { orgId: input.sessionOrgId ?? ORG };
        },
        getSettingsAssetUpload: async () => {
          calls.push("api:getSettingsAssetUpload");
          return input.record === undefined
            ? { storageBucket: "project-files", storagePath, contentType: "image/png" }
            : input.record;
        },
      };
      if (specifier === "@/lib/supabase/admin") return {
        createSupabaseAdminClient: () => {
          calls.push("storage-admin");
          return { storage: { from: (bucket: string) => {
            calls.push("bucket:" + bucket);
            return { download: async (key: string) => {
              calls.push("download:" + key);
              return { data: new Blob([new Uint8Array([137, 80, 78, 71])]), error: null };
            } };
          } } };
        },
      };
      throw new Error("Unexpected brand-assets route dependency: " + specifier);
    },
  });
  const GET = exports.GET as (
    request: Request,
    context: { params: Promise<{ orgId: string; assetKey: string }> },
  ) => Promise<Response>;
  return {
    calls,
    get: (orgId = ORG, assetKey = "logoUrl") =>
      GET(new Request("https://tradeos.example/brand"), {
        params: Promise.resolve({ orgId, assetKey }),
      }),
  };
}

test("unauthenticated brand-asset request never reads API or Storage", async () => {
  const route = await loadRoute({ token: null });
  const result = await route.get();
  assert.equal(result.status, 401);
  assert.deepEqual(route.calls, []);
});

test("foreign org id in the path 404s before any Storage touch", async () => {
  const route = await loadRoute({ token: "auth", sessionOrgId: FOREIGN_ORG });
  const result = await route.get(ORG);
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
  assert.equal(route.calls.includes("api:getSettingsAssetUpload"), false);
});

test("unpinned DB storage location never reaches Storage", async () => {
  const route = await loadRoute({
    token: "auth",
    record: {
      storageBucket: "project-files",
      storagePath: `organizations/${FOREIGN_ORG}/brand-assets/logoUrl-${OBJECT}`,
      contentType: "image/png",
    },
  });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("own-org brand asset downloads from the exact pinned path, private no-store", async () => {
  const route = await loadRoute({ token: "auth" });
  const result = await route.get();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.ok(route.calls.includes("bucket:project-files"));
  assert.ok(route.calls.includes("download:" + storagePath));
});
