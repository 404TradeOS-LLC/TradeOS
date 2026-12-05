import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Athena Ops displays registry review status independently from historical metrics", async () => {
  const page = await readFile(new URL("../../app/(app)/athena/ops/page.tsx", import.meta.url), "utf8");
  assert.match(page, /getAthenaSourceReviews\(access\.token, AbortSignal\.timeout\(3000\)\)/);
  assert.match(page, /Source review status/);
  assert.match(page, /Review overdue/);
  assert.match(page, /Provider connectivity is unmeasured/);
  assert.match(page, /Source review status is unavailable/);
});
