import assert from "node:assert/strict";
import test from "node:test";
import { dollarsToCents, expenseCategoryLabel, expenseReturnPath, formatCentsUsd, resolveExpenseDefaultIncurredOn } from "./job-expenses.ts";

test("dollars convert to integer cents exactly, rounding once", () => {
  assert.equal(dollarsToCents("19.99"), 1999);
  assert.equal(dollarsToCents("0.01"), 1);
  assert.equal(dollarsToCents("100"), 10000);
  assert.equal(dollarsToCents("10.005"), null);
  assert.equal(dollarsToCents("0"), null);
  assert.equal(dollarsToCents("-5"), null);
  assert.equal(dollarsToCents("abc"), null);
  assert.equal(dollarsToCents(""), null);
});

test("cents format as USD without float drift", () => {
  assert.equal(formatCentsUsd(1999), "$19.99");
  assert.equal(formatCentsUsd(7000), "$70.00");
  assert.equal(formatCentsUsd(97510), "$975.10");
});

test("category labels cover the estimate cost-type vocabulary", () => {
  assert.equal(expenseCategoryLabel("material"), "Materials");
  assert.equal(expenseCategoryLabel("subcontractor"), "Subcontractor");
  assert.equal(expenseCategoryLabel("unknown"), "unknown");
});

test("expense mutations return to the mounting context", () => {
  const jobId = "11111111-1111-4111-8111-111111111111";
  const projectId = "22222222-2222-4222-8222-222222222222";
  // Field page mount (default) is unchanged.
  assert.equal(expenseReturnPath(jobId), `/field?job=${jobId}&updated=1`);
  assert.equal(expenseReturnPath(jobId, null), `/field?job=${jobId}&updated=1`);
  // Project workspace mount returns to the project's Expenses tab.
  assert.equal(
    expenseReturnPath(jobId, projectId),
    `/projects/${projectId}?tab=expenses&updated=1`,
  );
  // A non-UUID return target is never honored as a path.
  assert.equal(expenseReturnPath(jobId, "https://evil.example"), `/field?job=${jobId}&updated=1`);
  assert.equal(expenseReturnPath(jobId, "../settings"), `/field?job=${jobId}&updated=1`);
});

test("expense default date uses the organization timezone, falling back to UTC when invalid", () => {
  // 02:00 UTC is still the previous evening in Indianapolis (EST, UTC-5).
  const now = new Date("2026-12-11T02:00:00Z");
  assert.equal(resolveExpenseDefaultIncurredOn("America/Indianapolis", now), "2026-12-10");
  assert.equal(resolveExpenseDefaultIncurredOn("UTC", now), "2026-12-11");
  // A nonempty invalid timezone (possible via the settings API, which only
  // length-checks it) must not throw; it falls back to the UTC date.
  assert.equal(resolveExpenseDefaultIncurredOn("Not/AZone", now), "2026-12-11");
  assert.equal(resolveExpenseDefaultIncurredOn("", now), "2026-12-11");
  assert.equal(resolveExpenseDefaultIncurredOn(null, now), "2026-12-11");
  assert.equal(resolveExpenseDefaultIncurredOn(undefined, now), "2026-12-11");
});
