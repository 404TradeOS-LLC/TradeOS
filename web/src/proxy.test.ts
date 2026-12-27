import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const appDirUrl = new URL("./app/(app)/", import.meta.url);
const proxyUrl = new URL("./proxy.ts", import.meta.url);

test("proxy matcher covers every protected (app) root", async () => {
  const entries = await readdir(appDirUrl, { withFileTypes: true });
  const roots = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.ok(roots.length > 0, "expected protected (app) route roots");

  const source = await readFile(proxyUrl, "utf8");
  const matchers = [...source.matchAll(/"(\/[^"]*)"/g)].map((m) => m[1]);

  const missing = roots.filter(
    (root) => !matchers.includes(`/${root}/:path*`)
  );
  assert.deepEqual(
    missing,
    [],
    `proxy matcher is missing protected roots: ${missing.join(", ")}`
  );
});
