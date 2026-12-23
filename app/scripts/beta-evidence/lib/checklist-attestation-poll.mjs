// Poll the authoritative estimate detail until BOTH Review readiness
// attestations (exclusionsReviewedAt, priceSourcesReviewedAt) are
// persisted server-side. The builder's checklist is optimistic since
// issue #1392: the tick, the "Checklist complete" text, and the enabled
// Finalize button all render from the query cache before the PATCH
// lands, so none of them is a settle signal for the server-side
// finalize gate. Clicking Finalize on the optimistic state races the
// in-flight PATCH and the server correctly refuses with 409
// ("cannot be finalized until price sources has been reviewed" —
// Beta Evidence run 51283767147, 768px, Dec 23 2026; the same sequence
// passed at 1440/1024 only because the PATCH won the race there).
// Returns the matching detail, or the last-seen detail (or null if
// nothing was ever read) when the timeout expires; the caller asserts
// on the result so a timeout surfaces as a business assertion naming
// the missing attestation, not a locator timeout.
export async function waitForChecklistAttestations(page, estimateId, { timeoutMs = 30_000, intervalMs = 500, maxConsecutiveFailures = 3 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  let consecutiveFailures = 0;
  while (Date.now() < deadline) {
    const detail = await page.evaluate(async (id) => {
      try {
        const response = await fetch(`/api/proxy/estimates/${id}`, {
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!response.ok) return null;
        return await response.json();
      } catch {
        return null;
      }
    }, estimateId);
    if (detail) {
      last = detail;
      consecutiveFailures = 0;
      if (detail.exclusionsReviewedAt != null && detail.priceSourcesReviewedAt != null) return detail;
    } else {
      // Same early-exit contract as waitForEstimateTotal: a dead
      // endpoint stops the poll instead of burning the full timeout,
      // and the caller still asserts on the last-seen detail.
      consecutiveFailures += 1;
      if (consecutiveFailures >= maxConsecutiveFailures) return last;
    }
    await page.waitForTimeout(intervalMs);
  }
  return last;
}
