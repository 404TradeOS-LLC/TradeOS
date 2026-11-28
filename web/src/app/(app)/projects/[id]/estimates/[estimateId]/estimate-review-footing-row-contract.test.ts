import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Review stage shows the footing assumption as a non-gating status row (DES-10 item 02)", async () => {
  const builder = await readSource("./builder.tsx");

  // One row, in the Review stage draft branch directly above the
  // readiness checklist, fed by the existing clarification query — no
  // new fetch.
  const reviewStage = builder.slice(
    builder.indexOf('<div hidden={activeStage !== "review"}'),
    builder.indexOf('<aside'),
  );
  assert.equal((reviewStage.match(/<FootingAssumptionReview/g) ?? []).length, 1);
  assert.match(reviewStage, /<FootingAssumptionReview\s*\n\s*clarification=\{clarification\.data\}\s*\n\s*clarificationEnabled=\{Boolean\(persistedScope\.trim\(\)\)\}\s*\n\s*clarificationPending=\{clarification\.isPending\}\s*\n\s*clarificationFailed=\{clarification\.isError\}\s*\n\s*onRetry=\{\(\) => void clarification\.refetch\(\)\}\s*\n\s*onReviewInScope=\{\(\) => void goToStage\("scope"\)\}/);
  assert.ok(reviewStage.indexOf("<FootingAssumptionReview") < reviewStage.indexOf("<EstimateReviewChecklist"));

  const row = builder.slice(builder.indexOf("function FootingAssumptionReview"), builder.indexOf("function EstimateReviewChecklist"));
  assert.match(row, /<section aria-label="Footing assumption review"/);
  assert.match(row, /Review the footing assumption/);
  // Uncertainty wording, aligned with ScopeClarificationSummary: saving
  // a scope answer neither removes line items nor records an exclusion,
  // so the row must not claim footing replacement is excluded.
  assert.match(row, /Footing replacement is unconfirmed — review before pricing replacement\./);
  // Status words mirror the Scope stage and the decision rail, so the
  // same persisted answer never reads differently in two places.
  assert.match(row, /Checking scope…/);
  assert.match(row, /No answer yet/);
  assert.match(row, /Existing footing suitability is unknown\. Replacement is unconfirmed — review before pricing it\./);
  assert.match(row, /Detail recorded/);
  assert.match(row, /Assumption kept/);
  assert.match(row, /Replacement stays unconfirmed until a site check — review before pricing it\./);
  assert.match(row, /Scope check could not load\. /);
  assert.match(row, /Retry scope check/);
  assert.match(row, /Review in Scope/);
  // The non-gating nature is stated in the UI, not just in a comment.
  assert.match(row, /This review does not block finalizing — exclusions and price sources are the finalize gate\./);
  // A status row, not a third checkbox: no attestation control, and the
  // row renders nothing when the scope raises no footing question.
  assert.doesNotMatch(row, /Checkbox|onCheckedChange/);
  assert.match(row, /if \(!clarificationEnabled \|\| clarification === null\) return null;/);
});

test("footing row announces status changes in a persistent polite live region", async () => {
  const builder = await readSource("./builder.tsx");
  const row = builder.slice(builder.indexOf("function FootingAssumptionReview"), builder.indexOf("function EstimateReviewChecklist"));

  // One persistent role="status" container holds the changing status
  // text, so a scope check completing while Review is visible is
  // announced without moving focus (CodeRabbit Minor on PR #1179).
  assert.equal((row.match(/<div role="status"/g) ?? []).length, 1);
  const statusAt = row.indexOf('<div role="status"');
  // Every status state renders inside that container: pending first,
  // then the saved-answer states.
  for (const text of ["Checking scope…", "No answer yet", "Detail recorded", "Assumption kept"]) {
    assert.ok(row.indexOf(text) > statusAt, `${text} renders inside the live region`);
  }
  // The Scope action stays outside the live region and never renders
  // while the check is pending (no behavior change there).
  assert.ok(row.indexOf("Review in Scope") > statusAt);
  assert.match(row, /clarificationPending \? null : \(\s*<Button type="button" variant="outline" size="sm" onClick=\{onReviewInScope\}>Review in Scope<\/Button>\s*\)/);
  // No focus move when the status changes.
  assert.doesNotMatch(row, /\.focus\(\)/);
  // The failed load keeps its own assertive alert, rendered in the
  // failed branch before the polite region — never nested inside it.
  assert.match(row, /role="alert"/);
  assert.ok(row.indexOf('role="alert"') < statusAt);
});

test("footing row renders nothing when the clarification query is disabled (no saved scope)", async () => {
  const builder = await readSource("./builder.tsx");

  // The clarification query only runs when scope text is saved
  // (`enabled: Boolean(persistedScope.trim())`). With no saved scope its
  // data stays `undefined` and `isPending` stays true forever, so the row
  // must be suppressed outright — it must never render a permanent
  // "Checking scope…" notice for a check that will never run.
  assert.match(builder, /enabled: Boolean\(persistedScope\.trim\(\)\)/);
  const reviewStage = builder.slice(
    builder.indexOf('<div hidden={activeStage !== "review"}'),
    builder.indexOf('<aside'),
  );
  assert.match(reviewStage, /clarificationEnabled=\{Boolean\(persistedScope\.trim\(\)\)\}/);
  const row = builder.slice(builder.indexOf("function FootingAssumptionReview"), builder.indexOf("function EstimateReviewChecklist"));
  // The disabled-query guard comes first, before the null-only guard it
  // replaces: a disabled query is not a "no footing question" answer.
  assert.match(row, /if \(!clarificationEnabled \|\| clarification === null\) return null;/);
  assert.doesNotMatch(row, /if \(clarification === null\) return null;/);
});

test("footing row leaves the two-item finalize gate unchanged (decision 22-B)", async () => {
  const builder = await readSource("./builder.tsx");

  // The gate is still exactly the two persisted attestations; the row
  // never appears in it.
  assert.match(builder, /reviewChecklistComplete = estimate\.exclusionsReviewedAt != null && estimate\.priceSourcesReviewedAt != null/);
  assert.match(builder, /disabled=\{finalizePending \|\| !reviewChecklistComplete\}/);
  assert.doesNotMatch(builder, /reviewChecklistComplete = [^\n]*clarification/);
  // The stale "depends on DES-10-F1 (Codex lane)" note is gone: F1
  // merged in #1090, and this row is what item 02 became.
  assert.doesNotMatch(builder, /depends on DES-10-F1 \(Codex lane\)/);
  assert.match(builder, /does not gate finalization/i);
});
