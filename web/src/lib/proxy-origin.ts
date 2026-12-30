const SAFE_PROXY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type ProxyOriginContext = {
  // Edge-supplied public host/proto (Render/Vercel set these; the internal
  // request URL behind the edge is https://localhost:<port>, so comparing
  // the browser Origin to request.url alone 403s every signed-in mutation
  // on Render — Finding X, Dec 28 2026). Only honored when TRUST_PROXY is
  // enabled, matching the backend's trust-proxy posture.
  forwardedHost?: string | null;
  forwardedProto?: string | null;
  env?: Record<string, string | undefined>;
};

function parseOrigin(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function trustProxyEnabled(env: Record<string, string | undefined>): boolean {
  const value = env.TRUST_PROXY?.trim().toLowerCase();
  return value === "1" || value === "true";
}

// The set of origins a browser mutation may legitimately come from: the
// request URL itself (direct/Vercel serving), the configured public app
// origin (APP_BASE_URL / NEXT_PUBLIC_APP_URL — authoritative when set),
// and, only behind a trusted proxy, the edge-forwarded public origin.
// Anything else fails closed.
export function trustedProxyOrigins(
  requestUrl: string,
  context: ProxyOriginContext = {},
): Set<string> {
  const env = context.env ?? process.env;
  const origins = new Set<string>();
  const requestOrigin = parseOrigin(requestUrl);
  if (requestOrigin) origins.add(requestOrigin);
  for (const value of [env.APP_BASE_URL, env.NEXT_PUBLIC_APP_URL]) {
    const origin = parseOrigin(value);
    if (origin) origins.add(origin);
  }
  const forwarded = trustedForwardedOrigin(context, env);
  if (forwarded) origins.add(forwarded);
  return origins;
}

function trustedForwardedOrigin(
  context: ProxyOriginContext,
  env: Record<string, string | undefined>,
): string | null {
  if (!trustProxyEnabled(env)) return null;
  const host = context.forwardedHost?.split(",")[0]?.trim();
  const proto = context.forwardedProto?.split(",")[0]?.trim().toLowerCase();
  if (!host || !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(host)) return null;
  const scheme = proto === "http" || proto === "https" ? proto : "https";
  return parseOrigin(`${scheme}://${host}`);
}

function isInternalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

// The public origin a server-side redirect may target. Behind Render's edge
// request.url is https://localhost:<port>, so building a redirect from it
// sends the browser to the visitor's own machine (Tier 1 item 7, Dec 29
// 2026: portal redemption). Resolution order mirrors trustedProxyOrigins:
// the configured public app origin (APP_BASE_URL / NEXT_PUBLIC_APP_URL,
// authoritative when set; HTTPS required in production), then the
// edge-forwarded origin (TRUST_PROXY only, so a spoofed X-Forwarded-Host
// can never become an open redirect), then the request origin itself when
// it is public (direct/Vercel serving) or local development. An internal
// request origin in production with no configured/trusted public origin
// fails closed (null) instead of emitting a localhost redirect.
// Configured public origin only (no request/forwarded fallback) — for
// build/render-time absolute URLs such as og:image metadataBase, where
// Next otherwise defaults to https://localhost:<port> behind Render's
// edge (Dec 29 2026). HTTPS required in production; null when unset.
export function resolveConfiguredPublicOrigin(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const production = env.NODE_ENV === "production";
  for (const value of [env.APP_BASE_URL, env.NEXT_PUBLIC_APP_URL]) {
    const origin = parseOrigin(value);
    if (origin && (!production || origin.startsWith("https://"))) return origin;
  }
  return null;
}

export function resolvePublicRedirectOrigin(
  requestUrl: string,
  context: ProxyOriginContext = {},
): string | null {
  const env = context.env ?? process.env;
  const production = env.NODE_ENV === "production";
  const configured = resolveConfiguredPublicOrigin(env);
  if (configured) return configured;
  const forwarded = trustedForwardedOrigin(context, env);
  if (forwarded) return forwarded;
  const requestOrigin = parseOrigin(requestUrl);
  if (!requestOrigin) return null;
  if (production && isInternalHostname(new URL(requestOrigin).hostname)) return null;
  return requestOrigin;
}

export function isTrustedProxyOrigin(
  originHeader: string | null,
  requestUrl: string,
  context: ProxyOriginContext = {},
): boolean {
  const origin = parseOrigin(originHeader);
  if (!origin) return false;
  return trustedProxyOrigins(requestUrl, context).has(origin);
}

export function shouldRejectProxyMutation(
  method: string,
  requestUrl: string,
  originHeader: string | null,
  secFetchSiteHeader: string | null = null,
  hasSameSiteProof: boolean = false,
  context: ProxyOriginContext = {},
): boolean {
  if (SAFE_PROXY_METHODS.has(method.toUpperCase())) return false;
  // The literal string "null" is the serialized opaque origin: browsers send
  // `Origin: null` on a POST when the source page suppresses its referrer
  // (the confirm flow declares Referrer-Policy: no-referrer, so Chrome sends
  // exactly this on the legitimate confirm-form POST — proven in a real
  // Chromium A/B). It carries no origin information, so it is treated as a
  // missing Origin and falls through to the proofs below; it is never
  // authoritative. A present, parseable Origin stays authoritative.
  if (originHeader && originHeader !== "null") {
    return !isTrustedProxyOrigin(originHeader, requestUrl, context);
  }

  // No (usable) Origin header: a same-origin browser navigation still proves
  // its origin through Sec-Fetch-Site, a forbidden header that websites
  // cannot forge. The confirm-form POST is the case this exists for: the
  // confirm flow declares Referrer-Policy: no-referrer, so Chrome sends
  // `Origin: null` on it (proven in a real Chromium A/B against the live
  // app: the POST carries Origin "null", Sec-Fetch-Site: same-origin, and the
  // valid-format pending-access cookie — the earlier "both headers stripped"
  // theory was wrong; curl cannot reproduce referrer-policy Origin
  // serialization). A present, parseable Origin stays authoritative: a
  // mismatched Origin is rejected even when Sec-Fetch-Site claims
  // same-origin. Callers that do not pass Sec-Fetch-Site keep the previous
  // behavior: a missing Origin is rejected.
  //
  // A same-site cookie is a second proof for the no-Origin case. The redeem
  // route passes whether the request carries a valid-format pending-access
  // cookie: that cookie is httpOnly, SameSite=strict, path-scoped, and
  // cleared on the redeem response, so a cross-site request cannot carry it.
  // A present Origin stays authoritative over the cookie proof as well.
  return secFetchSiteHeader !== "same-origin" && !hasSameSiteProof;
}
