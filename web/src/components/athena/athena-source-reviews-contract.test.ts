import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Athena Ops displays registry review status independently from historical metrics", async () => {
  const page = await readFile(new URL("../../app/(app)/athena/ops/page.tsx", import.meta.url), "utf8");
  const loadingBoundaries = page.match(/<Suspense[\s\S]*?<\/Suspense>/g) ?? [];
  assert.ok(loadingBoundaries.some((section) => section.includes("<AthenaOpsTelemetry token={access.token}") && !section.includes("<AthenaSourceReviews")));
  assert.ok(loadingBoundaries.some((section) => section.includes("<AthenaSourceReviews token={access.token}") && !section.includes("<AthenaOpsTelemetry")));
  assert.match(page, /getAthenaSourceReviews\(token, AbortSignal\.timeout\(3000\)\)/);
  assert.doesNotMatch(page, /const \[overviewResult, alertsResult, sourceReviewsResult\]/);
  assert.match(page, /Source review status/);
  assert.match(page, /Review overdue/);
  assert.match(page, /Provider connectivity is unmeasured/);
  assert.match(page, /Source review status is unavailable/);
});
