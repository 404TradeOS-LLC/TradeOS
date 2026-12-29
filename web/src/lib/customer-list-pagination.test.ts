import test from "node:test";
import assert from "node:assert/strict";
import {
  collectAllCustomerPages,
  parseCustomerListTotal,
} from "./customer-list-pagination.ts";

function rows(start: number, count: number): Array<{ id: string }> {
  return Array.from({ length: count }, (_, index) => ({ id: `customer-${start + index}` }));
}

test("pages through offsets until the reported total is collected (no silent 100-row cap)", async () => {
  const offsets: number[] = [];
  const all = await collectAllCustomerPages(
    async (offset, limit) => {
      offsets.push(offset);
      return { items: rows(offset, Math.min(limit, 639 - offset)), total: 639 };
    },
    250
  );

  assert.equal(all.length, 639);
  assert.deepEqual(offsets, [0, 250, 500]);
  assert.equal(all[638].id, "customer-638");
});

test("stops after one short page when the total fits in it", async () => {
  let calls = 0;
  const all = await collectAllCustomerPages(async () => {
    calls += 1;
    return { items: rows(0, 42), total: 42 };
  });

  assert.equal(all.length, 42);
  assert.equal(calls, 1);
});

test("without a total header, a short page marks the end", async () => {
  const pages = [rows(0, 250), rows(250, 17)];
  const all = await collectAllCustomerPages(async (offset) => ({
    items: pages[offset / 250],
    total: null,
  }));

  assert.equal(all.length, 267);
});

test("fails loudly instead of returning a truncated list when pages run dry before the total", async () => {
  await assert.rejects(
    collectAllCustomerPages(async (offset) => ({
      items: offset === 0 ? rows(0, 250) : [],
      total: 639,
    })),
    /Customer list incomplete: received 250 of 639/
  );
});

test("parses only non-negative integer totals", () => {
  assert.equal(parseCustomerListTotal("639"), 639);
  assert.equal(parseCustomerListTotal("0"), 0);
  assert.equal(parseCustomerListTotal(null), null);
  assert.equal(parseCustomerListTotal(""), null);
  assert.equal(parseCustomerListTotal("-1"), null);
  assert.equal(parseCustomerListTotal("1.5"), null);
  assert.equal(parseCustomerListTotal("many"), null);
});
