import { cspMode, sanitizeCspReport } from "@/lib/csp";

// Sink for CSP violation reports (report-uri in src/lib/csp.ts).
//
// Deliberately minimal: no storage, one structured log line per report,
// fields reduced by sanitizeCspReport (directive + origin/path only —
// query strings can carry auth/signed-URL tokens and never reach logs).
// Dark with the policy: while TRADEOS_CSP_MODE is off this route 404s,
// so it adds no unauthenticated surface until report-only is enabled.
// Before production enforce, put a rate limit in front of it — as an
// unauthenticated POST it can be used to spam logs (capped at 16 KiB
// per request here, but not rate-limited).
const MAX_BODY_BYTES = 16 * 1024;

export async function POST(request: Request): Promise<Response> {
  if (cspMode() === "off") {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  // Read with the cap enforced while streaming: an unauthenticated body
  // without Content-Length must not be buffered whole before the check.
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (reader) {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      // eslint-disable-next-line tradeos/no-silent-action-error -- aborted report stream, nothing to log or recover
      } catch {
        break;
      }
      const { done, value } = chunk;
      if (done || !value) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined); // eslint-disable-line tradeos/no-silent-action-error -- oversized report body, nothing to log
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
  }
  const text = new TextDecoder().decode(
    chunks.reduce((acc, c) => { const next = new Uint8Array(acc.length + c.length); next.set(acc); next.set(c, acc.length); return next; }, new Uint8Array(0)),
  );
  let body: unknown;
  try {
    body = JSON.parse(text);
    // eslint-disable-next-line tradeos/no-silent-action-error -- parse fallback: malformed report bodies are dropped by design, nothing to log or recover
  } catch {
    // Browsers send application/csp-report JSON; anything else is noise.
    // Answer 204 regardless so report delivery never retries.
    return new Response(null, { status: 204 });
  }
  const report = sanitizeCspReport(body);
  if (report) {
    console.warn("csp-violation", JSON.stringify(report));
  }
  return new Response(null, { status: 204 });
}
