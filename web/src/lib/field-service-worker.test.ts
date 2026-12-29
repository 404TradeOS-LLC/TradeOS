import test from "node:test";
import assert from "node:assert/strict";
import {
  FIELD_SERVICE_WORKER_PATH,
  FIELD_SERVICE_WORKER_SCOPE,
  FIELD_SHELL_CACHE_NAME,
  FIELD_SHELL_PRECACHE_PATHS,
  buildFieldServiceWorkerKillSwitchSource,
  buildFieldServiceWorkerSource,
  isFieldShellCacheablePath,
} from "./field-service-worker.ts";

test("only immutable static and brand paths may enter the shell cache", () => {
  assert.equal(isFieldShellCacheablePath("/_next/static/chunks/app.js"), true);
  assert.equal(isFieldShellCacheablePath("/brand/pwa-192.png"), true);
  // Authenticated documents, RSC payloads, API, and auth never cache.
  assert.equal(isFieldShellCacheablePath("/field"), false);
  assert.equal(isFieldShellCacheablePath("/api/proxy/jobs"), false);
  assert.equal(isFieldShellCacheablePath("/login"), false);
  assert.equal(isFieldShellCacheablePath("/dashboard"), false);
  for (const path of FIELD_SHELL_PRECACHE_PATHS) {
    assert.equal(isFieldShellCacheablePath(path), true, `precache path ${path} is cacheable`);
  }
});

test("worker is scoped to /field and precaches only the shell assets", () => {
  assert.equal(FIELD_SERVICE_WORKER_PATH, "/field-sw.js");
  assert.equal(FIELD_SERVICE_WORKER_SCOPE, "/field");
  const source = buildFieldServiceWorkerSource();
  assert.match(source, new RegExp(FIELD_SHELL_CACHE_NAME));
  for (const path of FIELD_SHELL_PRECACHE_PATHS) assert.ok(source.includes(path));
  // Old shell versions are purged on activate.
  assert.match(source, /key\.startsWith\(CACHE_PREFIX\) && key !== CACHE_NAME/);
});

test("worker never caches the authenticated field document or API traffic", () => {
  const source = buildFieldServiceWorkerSource();
  // Navigations are network-first with the generic offline shell;
  // there is no cache.put on the navigation path.
  assert.match(source, /request\.mode === "navigate" && url\.pathname\.startsWith\("\/field"\)/);
  assert.match(source, /fetch\(request\)\.catch/);
  assert.match(source, /You&rsquo;re offline/);
  assert.match(source, /Notes you already saved on this device are still saved/);
  // Non-GET and cross-origin requests are untouched.
  assert.match(source, /request\.method !== "GET"/);
  assert.match(source, /url\.origin !== self\.location\.origin/);
  // The only cache write is behind the static-asset allowlist.
  assert.equal(source.match(/cache\.put/g)?.length, 1);
  assert.match(source, /if \(!isCacheableStatic\(url\)\) return;/);
  assert.doesNotMatch(source, /\/api\//);
});

test("kill switch clears shell caches and unregisters", () => {
  const source = buildFieldServiceWorkerKillSwitchSource();
  assert.match(source, /caches\.delete\(key\)/);
  assert.match(source, /self\.registration\.unregister\(\)/);
  assert.doesNotMatch(source, /cache\.put|addAll/);
  assert.doesNotMatch(source, /addEventListener\("fetch"/);
});
