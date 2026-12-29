import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as settingsAssetUpload from "../../lib/settingsAssetUpload.ts";
import { hasAnyPermission } from "../../../../app/domain/contracts.ts";

// Suite B app-layer companion (behavioral): a read-only / non-admin role
// (technician — crm.read, no team/company/settings.manage) must be refused
// by the brand-asset upload/remove actions before any service-role Storage
// touch; an admin role proceeds. Permission checks use the real domain
// contracts, not a stubbed permission map.

const ORG = "11111111-1111-4111-8111-111111111111";

async function loadActions(input: { token: string | null; role: string }) {
  const source = await readFile(new URL("./settings.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls: string[] = [];
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(compiled, {
    exports, FormData, File, Blob, encodeURIComponent,
    console: { error: () => {} },
    require(specifier: string) {
      if (specifier === "@/lib/settingsAssetUpload") return settingsAssetUpload;
      if (specifier === "@/domain") return { hasAnyPermission };
      if (specifier === "@/lib/session") return { getSessionToken: async () => input.token };
      if (specifier === "@/lib/api") return {
        getOrganizationSettings: async () => ({ orgId: ORG, currentRole: input.role }),
        recordSettingsAssetUpload: async () => {
          calls.push("api:recordSettingsAssetUpload");
          return { previous: null };
        },
        clearSettingsAssetUpload: async () => {
          calls.push("api:clearSettingsAssetUpload");
          return { cleared: null };
        },
      };
      if (specifier === "@/lib/supabase/admin") return {
        createSupabaseAdminClient: () => {
          calls.push("storage-admin");
          return { storage: { from: (bucket: string) => {
            calls.push("bucket:" + bucket);
            return {
              upload: async (key: string) => {
                calls.push("upload:" + key);
                return { error: null };
              },
              remove: async (keys: string[]) => {
                calls.push("remove:" + keys.join(","));
                return { error: null };
              },
            };
          } } };
        },
      };
      throw new Error("Unexpected settings action dependency: " + specifier);
    },
  });
  return {
    calls,
    upload: exports.uploadSettingsAssetAction as (formData: FormData) => Promise<{ url?: string; error?: string }>,
    remove: exports.removeSettingsAssetAction as (assetKey: string) => Promise<{ ok?: true; error?: string }>,
  };
}

function logoFormData(): FormData {
  const formData = new FormData();
  formData.set("assetKey", "logoUrl");
  formData.set("file", new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" }));
  return formData;
}

test("technician (read-only for settings) upload is refused before Storage", async () => {
  const actions = await loadActions({ token: "auth", role: "technician" });
  const result = await actions.upload(logoFormData());
  assert.equal(result.error, "Admin access required.");
  assert.equal(result.url, undefined);
  assert.deepEqual(actions.calls, []);
});

test("technician remove is refused before metadata or Storage", async () => {
  const actions = await loadActions({ token: "auth", role: "technician" });
  const result = await actions.remove("logoUrl");
  assert.equal(result.error, "Admin access required.");
  assert.deepEqual(actions.calls, []);
});

test("unauthenticated upload never reaches Storage", async () => {
  const actions = await loadActions({ token: null, role: "admin" });
  const result = await actions.upload(logoFormData());
  assert.equal(result.error, "Not authenticated.");
  assert.deepEqual(actions.calls, []);
});

test("admin upload proceeds to the pinned bucket under the session org", async () => {
  const actions = await loadActions({ token: "auth", role: "admin" });
  const result = await actions.upload(logoFormData());
  assert.equal(result.error, undefined);
  assert.equal(result.url, `/api/brand-assets/${ORG}/logoUrl`);
  assert.ok(actions.calls.includes("bucket:project-files"));
  assert.ok(
    actions.calls.some((call) =>
      call.startsWith(`upload:organizations/${ORG}/brand-assets/logoUrl-`),
    ),
  );
});
