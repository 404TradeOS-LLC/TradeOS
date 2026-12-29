import { rateLimit } from "express-rate-limit";
import type { MemoryStore } from "express-rate-limit";
import { Request, Response } from "express";
import { customerPortalRateLimitKey, positiveIntEnv } from "./rateLimitKey";

/**
 * Customer-portal rate limiting, two layers (audit finding 6,
 * 2026-12-27), mirroring authRateLimit:
 *
 * 1. customerPortalRateLimit — tight budget keyed per presented
 *    token/credential/session (see rateLimitKey.ts), NOT per IP, so
 *    customers redeeming magic links through shared Vercel egress (with
 *    TRUST_PROXY unset, req.ip is the shared edge address) no longer
 *    share one bucket. Default 20 / 15 min per identity, unchanged
 *    from the previous IP-scoped budget.
 * 2. customerPortalIpRateLimit — coarse per-IP ceiling (default
 *    200 / 15 min) run first, so guessing distinct redeem tokens (a
 *    fresh per-token bucket per guess) still trips a bound.
 *
 * Direct top-level rateLimit() calls with the named import, mirroring
 * membershipsRateLimit (CodeQL missing-rate-limiting modeling).
 */
const windowMs = positiveIntEnv(process.env.CUSTOMER_PORTAL_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
const limit = positiveIntEnv(process.env.CUSTOMER_PORTAL_RATE_LIMIT_MAX, 20);
const ipLimit = positiveIntEnv(process.env.CUSTOMER_PORTAL_RATE_LIMIT_IP_MAX, 200);

const handler = (_req: Request, res: Response) => {
  res.status(429).json({ error: "Too many customer portal access attempts. Try again later." });
};

export const customerPortalIpRateLimit = rateLimit({
  windowMs,
  limit: ipLimit,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many customer portal access attempts. Try again later." },
  handler,
});

export const customerPortalRateLimit = rateLimit({
  windowMs,
  limit,
  keyGenerator: customerPortalRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many customer portal access attempts. Try again later." },
  handler,
});

/** Test-only factories: same limiter shapes, injectable store/budget. */
export function createCustomerPortalRateLimit(options: {
  windowMs?: number;
  limit?: number;
  store?: InstanceType<typeof MemoryStore>;
} = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit ?? limit,
    ...(options.store ? { store: options.store } : {}),
    keyGenerator: customerPortalRateLimitKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many customer portal access attempts. Try again later." },
    handler,
  });
}

export function createCustomerPortalIpRateLimit(options: {
  windowMs?: number;
  limit?: number;
  store?: InstanceType<typeof MemoryStore>;
} = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit ?? ipLimit,
    ...(options.store ? { store: options.store } : {}),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many customer portal access attempts. Try again later." },
    handler,
  });
}
