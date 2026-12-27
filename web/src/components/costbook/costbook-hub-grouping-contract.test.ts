import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Costbook hub tiers daily catalogs, evidence, and admin; Cost Items prominent (Lane F)", async () => {
  const page = await readSource("../../app/(app)/costbook/page.tsx");

  assert.match(page, /Daily catalogs/);
  assert.match(page, /id: "cost-items",\n\s+label: "Cost Items"/);
  // Cost Items is the first daily tab and the default area.
  assert.ok(page.indexOf('id: "cost-items"') < page.indexOf('id: "materials"'));
  assert.match(page, /: "cost-items";/);
  assert.match(page, /Evidence &amp; review/);
  assert.match(page, /Review queues/);
  assert.match(page, /ABC sandbox catalog — no prices/);
  assert.match(page, /Catalog administration/);
  // Cost Items no longer hides in the admin drawer; Import is not duplicated.
  assert.doesNotMatch(page, /AdminLink href="\/costbook\/cost-items"/);
  assert.equal((page.match(/\/costbook\/import/g) ?? []).length, 1);
  // ABC cluster lives here now, sandbox-labelled.
  assert.match(page, /id="abc-supplier"/);
  assert.match(page, /<AbcSupplierPanel/);
  assert.match(page, /Sandbox only: nothing here saves, applies, or trusts an ABC price/);
});
