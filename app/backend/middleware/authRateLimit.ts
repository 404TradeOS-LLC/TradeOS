import { rateLimit } from "express-rate-limit";
import type { MemoryStore } from "express-rate-limit";
import { Request, Response } from "express";
import { authRateLimitKey, positiveIntEnv } from "./rateLimitKey";

/**
 * Auth/TOTP rate limiting, two layers (audit finding 6, 2026-12-27):
 *
 * 1. authRateLimit — the tight budget a legitimate user feels, keyed
 *    per account/token/credential (see rateLimitKey.ts), NOT per IP:
 *    behind shared Vercel egress with TRUST_PROXY unset, an IP bucket
 *    throttled every user together. Default 20 / 15 min per identity,
 *    unchanged from the previous IP-scoped budget.
 * 2. authIpRateLimit — a coarse per-IP ceiling (default 200 / 15 min)
 *    run first on every auth/TOTP route, so guessing distinct
 *    emails/tokens (a fresh identity bucket per guess) still trips a
 *    bound. With TRUST_PROXY="1" this is per real client IP; while
 *    TRUST_PROXY is unset it is shared-egress-wide but sized so normal
 *    multi-user traffic does not trip it.
 *
 * Shape mirrors membershipsRateLimit: direct top-level rateLimit()
 * calls with the named import (CodeQL missing-rate-limiting modeling);
 * factories below exist only so tests can inject store/budget.
 * Per-instance memory store is the accepted limitation, same as the
 * other limiters.
 */
const windowMs = positiveIntEnv(process.env.AUTH_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
const max = positiveIntEnv(process.env.AUTH_RATE_LIMIT_MAX, 20);
const ipMax = positiveIntEnv(process.env.AUTH_RATE_LIMIT_IP_MAX, 200);

const handler = (_req: Request, res: Response) => {
  res.status(429).json({ error: "Too many attempts, try again later" });
};

export const authIpRateLimit = rateLimit({
  windowMs,
  max: ipMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts, try again later" },
  handler,
});

export const authRateLimit = rateLimit({
  windowMs,
  max,
  keyGenerator: authRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts, try again later" },
  handler,
});

/** Test-only factories: same limiter shapes, injectable store/budget. */
export function createAuthRateLimit(options: {
  windowMs?: number;
  limit?: number;
  store?: InstanceType<typeof MemoryStore>;
} = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit ?? max,
    ...(options.store ? { store: options.store } : {}),
    keyGenerator: authRateLimitKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts, try again later" },
    handler,
  });
}

export function createAuthIpRateLimit(options: {
  windowMs?: number;
  limit?: number;
  store?: InstanceType<typeof MemoryStore>;
} = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit ?? ipMax,
    ...(options.store ? { store: options.store } : {}),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts, try again later" },
    handler,
  });
}
