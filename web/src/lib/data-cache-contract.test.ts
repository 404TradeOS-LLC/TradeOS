import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..", "..");
const read = (relative: string) => readFileSync(join(webRoot, relative), "utf8");

const GETTERS: Array<{ name: string; namespace: string }> = [
  { name: "listCostbookDivisions", namespace: "costbook-divisions" },
  { name: "listCostbookCategories", namespace: "costbook-categories" },
  { name: "listCostbookSubcategories", namespace: "costbook-subcategories" },
  { name: "listCostbookMaterials", namespace: "costbook-materials" },
  { name: "listCostbookLaborRates", namespace: "costbook-labor-rates" },
  { name: "getKnowledgeStats", namespace: "knowledge-stats" },
  { name: "getKnowledgeTrades", namespace: "knowledge-trades" },
  { name: "getBrandStudioProfile", namespace: "brand-studio-profile" },
  { name: "getBrandStudioAssets", namespace: "brand-studio-assets" },
  { name: "getBrandStudioDocumentSettings", namespace: "brand-studio-document-settings" },
  { name: "getBrandStudioPreview", namespace: "brand-studio-preview" },
];

function getterBody(api: string, name: string): string {
  const start = api.indexOf(`export function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist in api.ts`);
  const nextExport = api.indexOf("\nexport function ", start + 1);
  return api.slice(start, nextExport === -1 ? undefined : nextExport);
}

describe("Data Cache wiring contract (Fluid PR-6, change 2.5)", () => {
  const api = read("src/lib/api.ts");

  for (const { name, namespace } of GETTERS) {
    it(`${name} is served through the verified cached read under the ${namespace} namespace`, () => {
      const body = getterBody(api, name);
      assert.match(
        body,
        new RegExp(`getVerifiedCachedOrgRead\\(\\s*token,\\s*"${namespace}"`),
        `${name} must call getVerifiedCachedOrgRead with namespace ${namespace}`,
      );
      // No getter may reach the Data Cache directly: the verified helper
      // is the only path that checks the caller first (P1 repair, #1176).
      assert.ok(!body.includes("cachedDataFetch("), `${name} must not call cachedDataFetch directly`);
      assert.ok(!body.includes("resolveDataCacheOrgId(token)"), `${name} must not resolve the orgId itself`);
    });
  }

  it("getVerifiedCachedOrgRead verifies the caller before any cache read and fails closed to an uncached fetch", () => {
    const start = api.indexOf("async function getVerifiedCachedOrgRead");
    assert.notEqual(start, -1, "the verified cached-read helper must exist in api.ts");
    const helper = api.slice(start, api.indexOf("\n}\n", start));
    assert.ok(helper.includes("resolveDataCacheOrgId(token)"), "the helper must resolve the orgId from the session token");
    assert.ok(helper.includes("if (!orgId) return fetchFn();"), "a token with no org claim must fail closed to an uncached fetch");
    assert.ok(
      helper.includes("if (await isVerifiedOrgMember(token, orgId, requiredPermission))"),
      "the helper must verify backend-confirmed membership (and the required permission, when given) before any cache read",
    );
    assert.ok(
      helper.includes("requiredPermission?: DomainPermission"),
      "the helper must accept the permission the caller's role must hold for the cached read",
    );
    assert.ok(
      helper.includes("return cachedDataFetch(namespace, orgId, paramsKey, fetchFn);"),
      "verified callers are served from the org-scoped Data Cache entry",
    );
    assert.ok(
      helper.includes("return fetchFn();"),
      "unverified callers fall back to the uncached fetch, where the backend enforces JWT + membership",
    );
    // Exactly one direct cachedDataFetch call in api.ts — inside this helper.
    assert.equal((api.match(/cachedDataFetch\(/g) ?? []).length, 1, "cachedDataFetch must be called only from the verified helper");
    assert.ok(
      api.includes('import { isVerifiedOrgMember } from "@/lib/verified-org-access";'),
      "api.ts must import the verifier",
    );
  });

  it("costbook getters gate the cache on costbook.read; brand-studio and knowledge getters require membership only", () => {
    // Every costbook list endpoint 403s a caller whose role lacks
    // costbook.read (a viewer is a member but holds no costbook.read), so
    // the cache must not serve those lists to such a caller either
    // (CodeRabbit Major, #1176).
    for (const name of [
      "listCostbookDivisions",
      "listCostbookCategories",
      "listCostbookSubcategories",
      "listCostbookMaterials",
      "listCostbookLaborRates",
    ]) {
      assert.ok(
        getterBody(api, name).includes('"costbook.read"'),
        `${name} must pass costbook.read to the verified cached read`,
      );
    }
    // The Brand Studio and Knowledge endpoints require no permission
    // beyond membership, so those getters must not pass one.
    for (const name of [
      "getKnowledgeStats",
      "getKnowledgeTrades",
      "getBrandStudioProfile",
      "getBrandStudioAssets",
      "getBrandStudioDocumentSettings",
      "getBrandStudioPreview",
    ]) {
      assert.ok(
        !getterBody(api, name).includes('"costbook.read"'),
        `${name} must not require costbook.read — its backend endpoint requires membership only`,
      );
    }
  });

  it("the layout shares the memberships fetch the cached getters verify against", () => {
    const layout = read("src/app/(app)/layout.tsx");
    assert.ok(
      layout.includes('import { getCachedWorkspaceMemberships } from "@/lib/verified-org-access";'),
      "the layout must import the shared cached memberships getter",
    );
    assert.ok(
      layout.includes("getCachedWorkspaceMemberships(token, controller.signal)"),
      "the layout must route its memberships lookup through the shared fetch",
    );
    assert.ok(
      !layout.includes("getWorkspaceMemberships(token, controller.signal)"),
      "the layout must not call the raw memberships getter — one memberships call per request",
    );
  });

  it("a successful Settings save invalidates the brand-studio profile and preview", () => {
    const settings = read("src/components/settings/settings-console.tsx");
    assert.ok(settings.includes('import { revalidateOrgDataCache } from "@/app/actions/data-cache";'));
    const saveStart = settings.indexOf("async function saveChanges()");
    assert.notEqual(saveStart, -1, "saveChanges must exist in settings-console.tsx");
    const saveBody = settings.slice(saveStart, settings.indexOf("function resetChanges", saveStart));
    assert.ok(
      saveBody.includes('await revalidateOrgDataCache(["brand-studio-profile", "brand-studio-preview"])'),
      "saveChanges must invalidate the brand-studio profile + preview after the PATCH succeeds, awaited so the save does not complete first",
    );
  });

  it("memberships stay uncached and no getter uses next: { revalidate } fetch caching", () => {
    const body = getterBody(api, "getWorkspaceMemberships");
    assert.ok(body.includes('cache: "no-store"'), "memberships must stay no-store");
    assert.ok(!body.includes("cachedDataFetch"), "memberships must never go through the Data Cache");
    assert.ok(
      !api.includes("next: { revalidate"),
      "no getter may use fetch-level revalidate (the URL, not the org, would key it)",
    );
  });

  it("the invalidation action resolves the org from the session and uses updateTag, never a bare revalidateTag", () => {
    const action = read("src/app/actions/data-cache.ts");
    assert.ok(action.includes("updateTag"), "the action must invalidate via updateTag");
    assert.ok(!action.includes("revalidateTag("), "no revalidateTag call — use updateTag in Next 16");
    assert.ok(action.includes("resolveDataCacheOrgId"), "the action must resolve the org from the session token");
    assert.ok(action.includes("isDataCacheNamespace"), "the action must reject namespaces outside the allowlist");
    assert.ok(action.includes("if (!orgId) return;"), "no-org sessions must not invalidate any tag");
  });

  it("every costbook client mutation flow revalidates its namespaces after a successful save", () => {
    const hierarchy = read("src/components/costbook/hierarchy-catalog.tsx");
    assert.ok(hierarchy.includes('import { revalidateOrgDataCache } from "@/app/actions/data-cache";'));
    for (const ns of ["costbook-divisions", "costbook-categories", "costbook-subcategories"]) {
      assert.ok(hierarchy.includes(`refreshHierarchyCache("${ns}")`), `hierarchy must revalidate ${ns}`);
    }
    // 1 helper definition + 9 handler call sites (create/update/deactivate x 3 resources).
    assert.equal((hierarchy.match(/refreshHierarchyCache\(/g) ?? []).length, 10);
    // Every handler awaits the invalidation before completing, so the user
    // cannot navigate onto the pre-mutation list (CodeRabbit Minor, #1176).
    assert.doesNotMatch(hierarchy, /\n      refreshHierarchyCache\(/, "hierarchy handlers must await the invalidation");

    const materials = read("src/components/costbook/materials-catalog.tsx");
    assert.ok(materials.includes('import { revalidateOrgDataCache } from "@/app/actions/data-cache";'));
    assert.ok(materials.includes('refreshMaterialsCache();'));
    // 1 helper definition + submit + deactivate.
    assert.equal((materials.match(/refreshMaterialsCache\(/g) ?? []).length, 3);
    assert.doesNotMatch(materials, /\n      refreshMaterialsCache\(\);/, "materials handlers must await the invalidation");

    const labor = read("src/components/costbook/labor-rates-catalog.tsx");
    assert.ok(labor.includes('import { revalidateOrgDataCache } from "@/app/actions/data-cache";'));
    assert.ok(labor.includes('refreshLaborRatesCache();'));
    // 1 helper definition + submit + deactivate.
    assert.equal((labor.match(/refreshLaborRatesCache\(/g) ?? []).length, 3);
    assert.doesNotMatch(labor, /\n      refreshLaborRatesCache\(\);/, "labor-rate handlers must await the invalidation");
  });

  it("every brand-studio mutation flow revalidates all four brand-studio namespaces", () => {
    const consoleSource = read("src/components/brand-studio/brand-studio-console.tsx");
    assert.ok(consoleSource.includes('import { revalidateOrgDataCache } from "@/app/actions/data-cache";'));
    // The helper revalidates the whole settings bundle: a save or an asset
    // change can affect any of the four getters.
    const helperStart = consoleSource.indexOf("function refreshBrandStudioCache()");
    assert.notEqual(helperStart, -1, "refreshBrandStudioCache helper must exist");
    const helperBody = consoleSource.slice(helperStart, consoleSource.indexOf("}", helperStart) + 1);
    for (const ns of [
      "brand-studio-profile",
      "brand-studio-assets",
      "brand-studio-document-settings",
      "brand-studio-preview",
    ]) {
      assert.ok(helperBody.includes(`"${ns}"`), `brand-studio helper must revalidate ${ns}`);
    }
    // 1 helper definition + saveAll (one per successful PUT) + persistBrandAssetProfile + deleteAsset.
    // (Lane F removed the manual addAsset registry form.)
    assert.equal((consoleSource.match(/refreshBrandStudioCache\(/g) ?? []).length, 5);
    // saveAll invalidates after each successful PUT, not once at the end:
    // a failure in one promise must not skip invalidation for a PUT that
    // already persisted (CodeRabbit Minor, #1176).
    const saveStart = consoleSource.indexOf("async function saveAll()");
    assert.notEqual(saveStart, -1, "saveAll must exist in brand-studio-console.tsx");
    const saveBody = consoleSource.slice(saveStart, consoleSource.indexOf("async function persistBrandAssetProfile", saveStart));
    assert.equal(
      (saveBody.match(/refreshBrandStudioCache\(/g) ?? []).length,
      2,
      "saveAll must invalidate once per PUT (profile + document settings)",
    );
    // Lane F: saveAll is sequential (profile PUT, invalidate, document
    // settings PUT, invalidate) so a half-save is reported per part.
    assert.ok(saveBody.includes("await refreshBrandStudioCache();"), "each sequential PUT must await its invalidation");
    // Every handler awaits the invalidation before completing, so the user
    // cannot navigate onto the pre-mutation settings (CodeRabbit Minor, #1176).
    assert.doesNotMatch(
      consoleSource,
      /\n\s*refreshBrandStudioCache\(\);/,
      "brand-studio handlers must await the invalidation",
    );
  });

  it("knowledge getters have no invalidation wiring — the snapshot is static per deployment", () => {
    for (const page of [
      "src/app/(app)/dashboard/knowledge-coverage/page.tsx",
      "src/app/(app)/projects/[id]/estimates/[estimateId]/assist/page.tsx",
    ]) {
      assert.ok(!read(page).includes("revalidateOrgDataCache"), `${page} must not revalidate knowledge tags`);
    }
    const action = read("src/app/actions/data-cache.ts");
    assert.ok(
      action.includes("resetKnowledgeRepositoryCache"),
      "the action must document why knowledge has no invalidation wiring",
    );
  });
});
