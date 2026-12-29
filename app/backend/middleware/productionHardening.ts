import { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { logInfo } from "../logging";
import { emitJourneySignal } from "../slo";

/**
 * Parse TRUST_PROXY fail-closed (audit finding 6, 2026-12-27).
 *
 * Only an explicitly configured, bounded value is trusted:
 *   - unset / "" / "false" / "0"        -> false (trust nothing; the
 *     safe local/no-proxy default, X-Forwarded-For is ignored)
 *   - integer hop count 1..10           -> that many hops ("1" is the
 *     Vercel single-edge-hop value; see app/.env.example)
 *   - "loopback" / "linklocal" / "uniquelocal" (comma list allowed)
 *   - comma list of IP / CIDR entries with a non-zero prefix length
 * Everything else — including "true" (trust every hop, which lets a
 * client spoof X-Forwarded-For and evade IP rate limiting), a /0 CIDR
 * (trust everyone), an implausible hop count, or unrecognized text —
 * is rejected to false rather than passed through to Express, where a
 * permissive or malformed value would either open the spoofing hole or
 * throw inside proxy-addr at request time. server.ts logs a warning
 * when a configured value is rejected this way.
 */
const TRUST_PROXY_NAMED_RANGES = new Set(["loopback", "linklocal", "uniquelocal"]);
const TRUST_PROXY_MAX_HOPS = 10;

function isBoundedTrustProxyEntry(entry: string): boolean {
  if (TRUST_PROXY_NAMED_RANGES.has(entry)) return true;
  const [address, prefix, ...rest] = entry.split("/");
  if (rest.length > 0) return false;
  const version = isIP(address);
  if (version === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d+$/.test(prefix)) return false;
  const prefixLength = Number(prefix);
  // /0 trusts every address — the CIDR spelling of "true". Reject it.
  return prefixLength >= 1 && prefixLength <= (version === 4 ? 32 : 128);
}

export function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (!raw || raw.trim().length === 0) return false;

  const normalized = raw.trim().toLowerCase();
  if (normalized === "false" || normalized === "0") return false;
  // "true" is deliberately NOT honored: see the fail-closed note above.
  if (normalized === "true") return false;

  if (/^\d+$/.test(normalized)) {
    const hops = Number(normalized);
    return hops >= 1 && hops <= TRUST_PROXY_MAX_HOPS ? hops : false;
  }

  const entries = normalized.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length > 0 && entries.every(isBoundedTrustProxyEntry)) {
    return entries.join(",");
  }

  return false;
}

/** True when TRUST_PROXY was configured but rejected by parseTrustProxy. */
export function trustProxyConfigRejected(raw: string | undefined): boolean {
  if (!raw || raw.trim().length === 0) return false;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "false" || normalized === "0") return false;
  return parseTrustProxy(raw) === false;
}

export function assignRequestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-request-id");
  const requestId = incoming && incoming.trim().length > 0 ? incoming.trim() : randomUUID();

  res.locals.requestId = requestId;
  res.setHeader("x-request-id", requestId);
  next();
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logInfo("request.completed", {
      requestId: res.locals.requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: Number(durationMs.toFixed(1)),
      ip: req.ip,
    });
    // S076: allowlisted SLO journey signal (journey id/method/status/
    // duration only — never the raw path above). No-op for unmeasured
    // paths and never throws into the measured journey. Journeys are
    // authenticated surfaces, but requestLogger runs before requireAuth,
    // so emission is guarded on the auth context requireAuth sets on
    // success (present by finish time): unauthenticated 401s must not
    // dilute journey availability, while authenticated 4xx/5xx stay in
    // the population. A 5xx without an auth context is a server-side
    // failure during authentication itself (e.g. the auth-context
    // transaction failing in a database outage) — that is exactly the
    // availability loss the error budget must see, so it emits too.
    if ((req as Request & { auth?: unknown }).auth || res.statusCode >= 500) {
      emitJourneySignal({
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs,
      });
    }
  });

  next();
}

// The production frontend is always allowed. Vercel Preview deployments of
// the "tradeos-costbook-web" project (URLs like
// https://tradeos-costbook-web-<hash>.vercel.app or
// https://tradeos-costbook-web-git-<branch>-<scope>.vercel.app) and localhost
// are allowed only on non-production deployments: a production API must not
// reflect preview/localhost origins just because they share the project
// name. Auth here is bearer-token-only (no cookies), so this is defense in
// depth rather than a credential-hijack fix. CORS_ADDITIONAL_ORIGINS
// (comma-separated, exact origins, no wildcards) remains the explicit
// operator escape hatch in every environment, e.g. pinning one exact
// preview origin against production on purpose.
const DEFAULT_ALLOWED_ORIGINS = ["https://app.404tradeos.com"];
const VERCEL_PREVIEW_ORIGIN_PATTERN = /^https:\/\/tradeos-costbook-web-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.vercel\.app$/;
const LOCALHOST_ORIGIN_PATTERN = /^http:\/\/localhost(?::\d+)?$/;

export interface CorsOriginEnv {
  VERCEL_ENV?: string;
  NODE_ENV?: string;
  APP_ENVIRONMENT?: string;
}

// Vercel sets NODE_ENV=production on Preview deployments too, so VERCEL_ENV
// is the discriminator there (mirrors domain/stagingAuth.ts). Any explicit
// production signal wins; NODE_ENV=production only decides when VERCEL_ENV
// is absent or unrecognized (self-hosted / local production builds), so an
// unknown deployment shape fails closed instead of inheriting preview
// origins.
export function isProductionCorsDeployment(env: CorsOriginEnv = process.env): boolean {
  if (env.APP_ENVIRONMENT?.trim().toLowerCase() === "production") return true;
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv === "production") return true;
  if (vercelEnv === "preview" || vercelEnv === "development") return false;
  return env.NODE_ENV?.trim().toLowerCase() === "production";
}

export function isAllowedCorsOrigin(
  origin: string | undefined,
  additionalOrigins?: string,
  env: CorsOriginEnv = process.env,
): boolean {
  // Requests with no Origin header (server-to-server calls, curl, same-origin
  // navigation) aren't subject to CORS at all — nothing to allow or deny.
  if (!origin) return true;
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return true;
  if (!isProductionCorsDeployment(env)) {
    if (VERCEL_PREVIEW_ORIGIN_PATTERN.test(origin)) return true;
    if (LOCALHOST_ORIGIN_PATTERN.test(origin)) return true;
  }

  const extras = (additionalOrigins ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return extras.includes(origin);
}

export function buildCorsOriginHandler(
  additionalOrigins: string | undefined = process.env.CORS_ADDITIONAL_ORIGINS,
  env: CorsOriginEnv = process.env,
): (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => void {
  return (origin, callback) => {
    if (isAllowedCorsOrigin(origin, additionalOrigins, env)) {
      callback(null, true);
    } else {
      callback(new Error(`Origin not allowed by CORS: ${origin}`));
    }
  };
}

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");

  if (process.env.ENABLE_STRICT_TRANSPORT_SECURITY === "true") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  if (req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store");
  }

  next();
}
