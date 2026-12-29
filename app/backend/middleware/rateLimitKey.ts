import { createHash } from "node:crypto";
import { Request } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { extractBearerToken } from "../auth/bearer";

/**
 * Identity keying for the auth and customer-portal limiters (audit
 * finding 6, 2026-12-27).
 *
 * Both limiters used to key solely on the client IP. Behind Vercel's
 * shared egress — and with TRUST_PROXY unset in production, so req.ip is
 * the shared edge address rather than the real client — every user
 * shared one 20-requests-per-15-minutes bucket, so ordinary sign-ins
 * (or portal redeems) from different people could lock each other out.
 *
 * The primary budget now keys on the account/token being presented,
 * mirroring membershipsRateLimit/totpStatusRateLimit:
 *   - body email (signup/login/password-reset request) -> per-account
 *   - body token / refreshToken / challengeToken       -> per-token
 *   - Authorization header (bootstrap/logout/select-org/TOTP/staff
 *     portal issue+revoke)                             -> per-credential
 *   - portal session header (portal pay)               -> per-session
 * Portal keying is route-aware: only the credential the matched route
 * consumes counts (see customerPortalRateLimitKey).
 * Only a SHA-256 hash of the presented value enters the store; the raw
 * email/token/credential never does, and no regex parses it.
 *
 * Per-identity keying alone would let an attacker guessing *distinct*
 * tokens/emails mint a fresh bucket per guess, so each route ALSO runs
 * a coarse per-IP ceiling limiter (authIpRateLimit /
 * customerPortalIpRateLimit) with a much larger budget. That ceiling is
 * the abuse backstop; the per-identity budget is what a legitimate user
 * feels. When TRUST_PROXY is correctly configured ("1" on Vercel) the
 * ceiling is per real client IP; while it is unset the ceiling is
 * shared-egress-wide but sized (default 200/15min) so normal multi-user
 * traffic does not trip it.
 *
 * Requests presenting no identity at all (malformed bodies) fall back
 * to the IP key via express-rate-limit's ipKeyGenerator (IPv6-safe
 * subnet masking); they would fail validation/auth downstream anyway.
 */

function hashKey(prefix: string, value: string): string {
  return `${prefix}:${createHash("sha256").update(value).digest("hex")}`;
}

/** Bounded string field from a JSON body; anything else is absent. */
function bodyString(req: Request, field: string, maxLength = 1024): string | undefined {
  const body = req.body as Record<string, unknown> | undefined;
  const value = body?.[field];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return undefined;
  return trimmed;
}

function ipFallbackKey(req: Request): string {
  return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
}

/** Per-account/per-token/per-credential key for auth + TOTP routes. */
export function authRateLimitKey(req: Request): string {
  const email = bodyString(req, "email", 320);
  if (email) return hashKey("acct", email.toLowerCase());
  for (const field of ["challengeToken", "refreshToken", "token"]) {
    const token = bodyString(req, field, 512);
    if (token) return hashKey("tok", token);
  }
  // Normalize through the same parser requireAuth uses: scheme case and
  // separator whitespace must not mint fresh buckets for one credential.
  const bearer = extractBearerToken(req.header("authorization"));
  if (bearer) return hashKey("cred", bearer);
  return ipFallbackKey(req);
}

/**
 * Route-relative path for the portal router, whether the limiter runs
 * inside the mounted router (req.path is already relative) or a caller
 * presents the full mounted URL. Query strings never participate.
 */
function portalRoutePath(req: Request): string {
  const raw =
    (typeof req.path === "string" && req.path) ||
    (typeof req.originalUrl === "string" ? req.originalUrl.split("?")[0] : "");
  const mount = "/api/v1/customer-portal";
  return raw === mount ? "/" : raw.startsWith(`${mount}/`) ? raw.slice(mount.length) : raw;
}

/**
 * Per-token/per-credential/per-session key for customer-portal routes,
 * selected by the credential each route actually consumes (#1727):
 *   - POST /redeem                  -> body token (magic-link value)
 *   - POST /access-tokens[/:id/revoke] -> staff Authorization bearer
 *   - POST /invoices/:id/pay        -> x-tradeos-portal-session header
 * Headers/body fields a route never validates must not mint a fresh
 * identity bucket: previously an arbitrary rotating
 * x-tradeos-portal-session header took precedence on redeem and the
 * staff routes, bypassing the 20-attempt identity budget. Unknown
 * routes fail closed to the IP key rather than trusting any presented
 * credential. Cookie/customerId are consumed by no limited route and
 * are never key material.
 */
export function customerPortalRateLimitKey(req: Request): string {
  const path = portalRoutePath(req);
  if (path === "/redeem") {
    const token = bodyString(req, "token", 128);
    if (token) return hashKey("tok", token);
  } else if (path === "/access-tokens" || /^\/access-tokens\/[^/]+\/revoke$/.test(path)) {
    const bearer = extractBearerToken(req.header("authorization"));
    if (bearer) return hashKey("cred", bearer);
  } else if (/^\/invoices\/[^/]+\/pay$/.test(path)) {
    const portalSession = req.header("x-tradeos-portal-session")?.trim();
    if (portalSession) return hashKey("sess", portalSession);
  }
  return ipFallbackKey(req);
}

/** Positive-integer env value, or the fallback when unset/invalid. */
export function positiveIntEnv(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
