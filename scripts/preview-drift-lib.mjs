// Classification for the Preview DATABASE_URL drift detector
// (.github/workflows/preview-database-url-drift.yml, issue #1610).
//
// Fail-closed by default: a failed /ready fetch, a not_ready status, or a
// projectRef that does not parse/match all count as drift. The one
// exception is a Vercel serving pause: HTTP 402 with a DEPLOYMENT_DISABLED
// body means the deployment is not serving at all (fair-use CPU pause,
// Dec 24 2026 – Jan 23 2027), so its DATABASE_URL binding is unobservable,
// not drifted. Counting it as drift opened #1610 with every target 402.
// A 402 without the DEPLOYMENT_DISABLED marker stays drift (fail closed).
//
// CLI: node scripts/preview-drift-lib.mjs classify <http_code> <expected_ref>
//      reads the /ready body on stdin, prints one verdict word:
//      ok | drift | paused

export function classifyReadyProbe({ httpCode, body, expectedRef }) {
  const text = typeof body === "string" ? body : "";
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const observed = parsed?.checks?.database?.projectRef ?? null;
  const status = parsed?.status ?? null;

  if (String(httpCode) === "402" && text.includes("DEPLOYMENT_DISABLED")) {
    return {
      verdict: "paused",
      observed,
      status,
      reason: "serving paused (402 DEPLOYMENT_DISABLED); binding unobservable",
    };
  }
  if (String(httpCode) === "200" && status === "ready" && observed === expectedRef) {
    return { verdict: "ok", observed, status, reason: "expected ref reported" };
  }
  return {
    verdict: "drift",
    observed,
    status,
    reason: `HTTP ${httpCode || "none"}, status ${status ?? "unknown"}, observed projectRef '${observed ?? "none"}' != expected '${expectedRef}'`,
  };
}

// Drift is declared only on an actual drift verdict. Paused targets are
// reported separately so a full serving pause reads as inconclusive,
// never as a clean bill of health and never as drift.
export function summarizeProbes(results) {
  const counts = { ok: 0, drift: 0, paused: 0 };
  for (const result of results) {
    if (result.verdict in counts) counts[result.verdict] += 1;
  }
  return {
    ok: counts.ok,
    driftCount: counts.drift,
    paused: counts.paused,
    drift: counts.drift > 0,
    inconclusive: counts.drift === 0 && counts.paused > 0,
  };
}

if (process.argv[2] === "classify") {
  const [, , , httpCode, expectedRef] = process.argv;
  let body = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    body += chunk;
  });
  process.stdin.on("end", () => {
    const { verdict } = classifyReadyProbe({ httpCode, body, expectedRef });
    process.stdout.write(`${verdict}\n`);
  });
}
