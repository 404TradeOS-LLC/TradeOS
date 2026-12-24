import { createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import type { MemoryStore } from "express-rate-limit";
import { Request, Response } from "express";

/**
 * Per-credential rate limit for GET /api/v1/account/2fa (TOTP status).
 *
 * Why a dedicated limiter instead of the shared auth limit: the status
 * read is an ordinary authenticated read — the web login action calls it
 * on every successful sign-in and the Security page calls it on visit,
 * even while enrollment is dark. The shared authRateLimit budget
 * (20 requests / 15 min, IP-scoped) is also the login/bootstrap/refresh/
 * password-recovery budget, and Next.js server-side requests share
 * egress IPs, so status reads could exhaust it and 429 unrelated users'
 * sign-ins. This limiter gives status reads their own generous
 * per-credential budget (600 / 15 min, mirroring membershipsRateLimit),
 * leaving the tight IP budget to the credential-guessing surfaces. The
 * mutating /2fa routes keep authRateLimit.
 *
 * Keying mirrors membershipsRateLimit: SHA-256 of the whole
 * Authorization header (never the raw value, no regex parsing), so each
 * credential gets its own bucket and shared egress IPs do not couple
 * users together. Requests with no header share one "unknown" bucket;
 * they 401 at requireAuth anyway. Per-instance memory store, same
 * accepted limitation as the other limiters.
 *
 * Shape mirrors membershipsRateLimit: a direct top-level rateLimit()
 * call with the named import (CodeQL missing-rate-limiting modeling);
 * the factory exists only for tests.
 */
const windowMs = Number(process.env.TOTP_STATUS_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000;
const limit = Number(process.env.TOTP_STATUS_RATE_LIMIT_MAX) || 600;

/** Bucket key: SHA-256 of the Authorization header value, or "unknown". */
function totpStatusKey(req: Request): string {
  const bearer = req.header("authorization");
  if (!bearer) return "unknown";
  return createHash("sha256").update(bearer).digest("hex");
}

export const totpStatusRateLimit = rateLimit({
  windowMs,
  limit,
  keyGenerator: totpStatusKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many status requests, try again later" },
  handler: (_req: Request, res: Response) => {
    res.status(429).json({ error: "Too many status requests, try again later" });
  },
});

/** Test-only factory: same limiter shape, with an injectable store/budget. */
export function createTotpStatusRateLimit(options: {
  windowMs?: number;
  limit?: number;
  store?: InstanceType<typeof MemoryStore>;
} = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit ?? limit,
    ...(options.store ? { store: options.store } : {}),
    keyGenerator: totpStatusKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many status requests, try again later" },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ error: "Too many status requests, try again later" });
    },
  });
}
