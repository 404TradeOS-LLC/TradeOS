// Builds the upstream path for the catch-all backend proxies
// (/api/proxy, /api/documents, /api/customer-portal).
//
// Catch-all segments arrive URL-decoded, so a segment can be ".." or
// contain "/" / "\" / control characters. Joining them raw into the
// upstream URL lets fetch's URL normalization collapse ".." and escape
// the intended /api/v1/... prefix (e.g. toward /api/cron/* or /admin),
// carrying the caller's forwarded session token with it. Backend authz
// still applies, but the proxy must not widen its own surface.
//
// Returns null for any segment that is empty, "." / "..", or contains
// a path separator or control character; otherwise each segment is
// percent-encoded so it stays exactly one upstream path segment.
export function buildProxyPath(segments: string[]): string | null {
  if (segments.length === 0) return null;
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      /[/\\\u0000-\u001f\u007f]/.test(segment)
    ) {
      return null;
    }
  }
  return segments.map((segment) => encodeURIComponent(segment)).join("/");
}
