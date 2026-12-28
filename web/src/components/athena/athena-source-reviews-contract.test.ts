import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Athena Operations Overview displays registry review status independently from historical metrics", async () => {
  const page = await readFile(new URL("./athena-overview-section.tsx", import.meta.url), "utf8");
  const loadingBoundaries = page.match(/<Suspense[\s\S]*?<\/Suspense>/g) ?? [];
  assert.ok(loadingBoundaries.some((section) => section.includes("<AthenaOpsTelemetry token={token}") && !section.includes("<AthenaSourceReviews")));
  assert.ok(loadingBoundaries.some((section) => section.includes("<AthenaSourceReviews token={token}") && !section.includes("<AthenaOpsTelemetry")));
  assert.match(page, /getAthenaSourceReviews\(token, AbortSignal\.timeout\(3000\)\)/);
  assert.doesNotMatch(page, /const \[overviewResult, alertsResult, sourceReviewsResult\]/);
  assert.match(page, /Source review status/);
  assert.match(page, /Review overdue/);
  assert.match(page, /Provider connectivity is unmeasured/);
  assert.match(page, /Source review status is unavailable/);
});
