// Poll the authoritative project site-visit list until the visit carrying
// the exact evidence notes appears. Finish Visit is a server action that
// redirects back to the SAME intake URL it was submitted from
// (createSiteVisitAction in web/src/app/actions/projects.ts), so a
// waitForURL on that URL is already satisfied before the click and gives
// no completion signal: a one-shot list read races the create and can
// observe the pre-save list (S067 run 50987591947 failed exactly there —
// list HTTP 200, jobId=missing — with every earlier check green). The
// persisted record itself is the only honest settle signal. Returns the
// last-seen { status, visit, visitCount, attempts } when the timeout
// expires or the list endpoint keeps failing; the caller asserts on the
// result so a genuine create failure still surfaces as a business
// assertion, not a locator timeout or a silent pass.
export async function waitForSiteVisitByNotes(
  fetchVisits,
  notes,
  { timeoutMs = 60_000, intervalMs = 1000, maxConsecutiveFailures = 3, sleep } = {},
) {
  const wait = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + timeoutMs;
  let last = { status: null, visit: null, visitCount: null, attempts: 0 };
  let consecutiveFailures = 0;
  while (Date.now() < deadline) {
    let result = null;
    try {
      result = await fetchVisits();
    } catch {
      result = null;
    }
    last = { ...last, attempts: last.attempts + 1 };
    if (result && result.status === 200 && Array.isArray(result.body)) {
      consecutiveFailures = 0;
      const visit = result.body.find((entry) => entry?.notes === notes) ?? null;
      last = { status: result.status, visit, visitCount: result.body.length, attempts: last.attempts };
      if (visit) return last;
    } else {
      // The list endpoint is failing: stop burning one request per second
      // against it for the full timeout. A transient blip still recovers
      // (the counter resets on the next successful read), and the caller
      // asserts on the result, so an early return still fails honestly.
      consecutiveFailures += 1;
      last = {
        status: result?.status ?? null,
        visit: null,
        visitCount: null,
        attempts: last.attempts,
      };
      if (consecutiveFailures >= maxConsecutiveFailures) return last;
    }
    if (Date.now() + intervalMs >= deadline) break;
    await wait(intervalMs);
  }
  return last;
}
