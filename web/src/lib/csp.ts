// Nonce-based Content-Security-Policy for the web origin, shipped dark.
//
// The sec-audit lane (security-headers.ts) already enforces
// `frame-ancestors 'self'` plus the other baseline headers. This module is
// the deferred full policy: script-src locked to a per-request nonce with
// 'strict-dynamic', so Next.js bootstrap/RSC inline scripts and the one
// hand-written inline script (theme init in app/layout.tsx) run without
// 'unsafe-inline'.
//
// Rollout is gated by TRADEOS_CSP_MODE (server-only env):
//   unset / "off"  — dark. Proxy behaves exactly as before, no CSP header
//                    beyond the static frame-ancestors one, pages keep
//                    static rendering. This is the default everywhere.
//   "report-only"  — full policy sent as Content-Security-Policy-Report-Only;
//                    browsers report violations to /api/csp-report and block
//                    nothing. First step on staging.
//   "enforce"      — full policy sent as Content-Security-Policy. Only after
//                    report-only is clean on staging (see
//                    docs/architecture/CSP_NONCE_ROLLOUT.md).
//
// Two mechanics that are easy to get wrong:
// 1. Next.js stamps its framework scripts/styles with a nonce it parses
//    from the *request* header named "Content-Security-Policy" during
//    rendering — even when the *response* header is Report-Only. The proxy
//    therefore always sets the enforcing name on the request and only the
//    response name varies by mode. Without this, report-only would flood
//    with framework-script violations and prove nothing.
// 2. A per-request nonce forces dynamic rendering of every page that uses
//    it (no static HTML / ISR). That is a real perf trade (S094 budgets),
//    which is why this ships dark and why mode changes require a redeploy:
//    flipping the env var on a build produced with the mode off would send
//    a nonce header over cached static HTML whose scripts carry no nonce —
//    harmless noise in report-only, a broken site in enforce.

export type CspMode = "off" | "report-only" | "enforce";

export function cspMode(
  env: Record<string, string | undefined> = process.env,
): CspMode {
  const value = env.TRADEOS_CSP_MODE?.trim();
  // Unknown values stay dark rather than guessing: a typo must never turn
  // a report-only rollout into an enforcing one (or vice versa). The
  // rollout doc calls for verifying the response header after each change,
  // which catches a typo'd value staying off.
  if (value === "report-only" || value === "enforce") return value;
  return "off";
}

/** Response header name for a mode; null when dark. */
export function cspResponseHeaderName(mode: CspMode): string | null {
  if (mode === "report-only") return "Content-Security-Policy-Report-Only";
  if (mode === "enforce") return "Content-Security-Policy";
  return null;
}

export function generateNonce(): string {
  // Official Next.js CSP recipe. randomUUID gives 122 bits of entropy;
  // base64 keeps it inside the CSP nonce grammar.
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

const NONCE_PATTERN = /^[A-Za-z0-9+/=_-]+$/;

/**
 * Origin allowed for Supabase Storage images (project photos, brand
 * assets served via signed/public storage URLs). Returns null for
 * anything that is not a plain https origin (http only for localhost
 * dev), so a malformed env value can never inject extra CSP sources —
 * URL.origin serialization drops path/query/credentials by construction.
 */
export function supabaseStorageOrigin(
  supabaseUrl: string | undefined,
): string | null {
  if (!supabaseUrl) return null;
  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    return null;
  }
  const isLocalhost =
    url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(isLocalhost && url.protocol === "http:")) {
    return null;
  }
  return url.origin;
}

export interface CspOptions {
  nonce: string;
  mode: Exclude<CspMode, "off">;
  /** React dev tooling uses eval; production must never allow it. */
  isDev: boolean;
  supabaseUrl?: string;
}

// Source inventory (audited Dec 25, 2026 — see rollout doc):
// - Scripts: Next bundles + inline bootstrap/theme only. SpeedInsights
//   injects its script from inside a nonce-trusted bundle, so
//   'strict-dynamic' propagates trust to it; no host allowlist needed
//   (and 'self' would be ignored under strict-dynamic anyway — kept for
//   older browsers without strict-dynamic support).
// - Styles: Tailwind stylesheet is same-origin; Next stamps its inline
//   style tags with the nonce. React/framer-motion/Leaflet style
//   *attributes* cannot carry a nonce, so style-src-attr keeps
//   'unsafe-inline' — a much smaller surface than script unsafe-inline.
// - Images: same-origin, data: (signatures, QR, Athena photo), blob:
//   (upload previews), OpenStreetMap tiles (dashboard maps), Supabase
//   Storage origin (project photos / brand assets).
// - Connect: same-origin only. There is no browser Supabase client
//   (auth/storage go through server actions and same-origin proxies),
//   and weather/geocode/GitHub calls are server-side. Report-only will
//   surface anything this audit missed before enforce.
// - Frames: same-origin PDF preview iframe (+blob:) and the Google
//   Search Suggestions srcDoc iframe (athena web research, sandboxed
//   with no allow-scripts/allow-same-origin) — frame-src 'self'
//   permits srcDoc navigation. Caveat before enforce: a srcDoc
//   document inherits this policy, so style-src 'nonce-…' would block
//   Google's inline <style> inside that frame; verify in report-only
//   on staging with a real grounded finding before enforcing.
//   frame-ancestors 'self' matches the already-enforcing static header.
// - Forms: same-origin only (server actions). Stripe Checkout and
//   Supabase OAuth are top-level navigations, not form posts, so they
//   need no form-action entry. No navigate-to directive is set.
export function buildContentSecurityPolicy(options: CspOptions): string {
  const { nonce, mode, isDev } = options;
  if (!NONCE_PATTERN.test(nonce)) {
    throw new Error("CSP nonce contains characters outside the nonce grammar");
  }
  const storageOrigin = supabaseStorageOrigin(options.supabaseUrl);
  const directives: string[] = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' data: blob: https://tile.openstreetmap.org${storageOrigin ? ` ${storageOrigin}` : ""}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "manifest-src 'self'",
    "report-uri /api/csp-report",
  ];
  // Ignored in report-only policies; only meaningful (and only safe to
  // assert) when enforcing on the HTTPS hosts.
  if (mode === "enforce" && !isDev) {
    directives.push("upgrade-insecure-requests");
  }
  return directives.join("; ");
}

// --- Violation report sanitizing (/api/csp-report) -----------------------

export interface SanitizedCspReport {
  directive: string;
  blockedUri: string;
  documentUri: string;
  disposition: string;
}

const MAX_FIELD_LENGTH = 200;

function truncate(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_FIELD_LENGTH) : "";
}

/**
 * Reduce a browser CSP report to the fields worth logging. URLs are cut
 * to origin + path: query strings on document/blocked URIs can carry
 * tokens (auth callbacks, signed URLs) and must never land in logs.
 * Accepts the classic report-uri shape ({ "csp-report": {...} }); returns
 * null for anything unrecognized so the route can drop it silently.
 */
export function sanitizeCspReport(body: unknown): SanitizedCspReport | null {
  if (typeof body !== "object" || body === null) return null;
  const report = (body as Record<string, unknown>)["csp-report"];
  if (typeof report !== "object" || report === null) return null;
  const fields = report as Record<string, unknown>;
  const directive = truncate(
    fields["effective-directive"] ?? fields["violated-directive"],
  );
  if (!directive) return null;
  return {
    directive,
    blockedUri: originAndPath(truncate(fields["blocked-uri"])),
    documentUri: originAndPath(truncate(fields["document-uri"])),
    disposition: truncate(fields["disposition"]),
  };
}

function originAndPath(value: string): string {
  if (!value) return "";
  // Keywords like "inline" / "eval" / "data" are the useful signal and
  // are not URLs; keep them as-is.
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`.slice(0, MAX_FIELD_LENGTH);
  } catch {
    return value;
  }
}
