import { createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import type { MemoryStore } from "express-rate-limit";
import { Request, Response } from "express";
import type { AuthedRequest } from "./auth";

/**
 * Per-user rate limit for POST /api/v1/athena/chat (lane5 security
 * residue, Dec 27, 2026). Chat is the Gemini-spend surface: the daily
 * spend cap bounds total dollars, but nothing bounded request rate, so
 * a tight loop could burn the day's budget in minutes and starve real
 * use. This limiter blunts that loop; it does not replace the spend
 * cap, and the spend-reservation design remains a separate follow-up
 * after the #1631 enable stack.
 *
 * DARK BY DEFAULT: inert unless ATHENA_CHAT_RATE_LIMIT_ENABLED is
 * exactly "true" (checked per request, so enabling needs no code
 * change). Merging this lane changes no live behavior; enablement is
 * a separate founder word, like the other dark Athena slices.
 *
 * KEYING: requireAuth runs before athenaChatRouter in server.ts, so
 * the verified orgId/userId are available and the bucket is
 * `orgId:userId` — one user's loop cannot throttle a teammate, and
 * the same user in two orgs gets separate budgets. Requests that
 * somehow arrive without an auth context fall back to a SHA-256 hash
 * of the Authorization header (membershipsRateLimit pattern; raw
 * header never stored, no regex), or a shared "unknown" bucket.
 * IP keying is deliberately not used: the web proxy egresses from
 * shared IPs, so an IP bucket would throttle everyone together.
 *
 * BUDGET: 30 requests / 5 minutes per user by default, mirroring
 * aiEstimateRateLimit — far above human chat pace, far below a loop.
 * Per-instance memory store (accepted limitation, same as the other
 * limiters): effective budget is per active instance, not global;
 * no shared store is provisioned and none is added here.
 *
 * Shape mirrors membershipsRateLimit: direct top-level rateLimit()
 * call with the named import (CodeQL missing-rate-limiting modeling);
 * the factory exists only so tests can inject a store/budget/flag.
 */
const DEFAULT_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_LIMIT = 30;
// Node timers overflow above 2^31-1 ms (fires every millisecond), and a
// negative/Infinity limit either 429s everything or disables throttling.
// Invalid configuration falls back to the defaults, never to a broken
// or absent limit.
const MAX_WINDOW_MS = 2_147_483_647;

export function resolveAthenaChatRateLimitConfig(
  rawWindowMs: unknown,
  rawLimit: unknown,
): { windowMs: number; limit: number } {
  const parsedWindow = Number(rawWindowMs);
  const parsedLimit = Number(rawLimit);
  return {
    windowMs:
      Number.isInteger(parsedWindow) && parsedWindow > 0 && parsedWindow <= MAX_WINDOW_MS
        ? parsedWindow
        : DEFAULT_WINDOW_MS,
    limit: Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : DEFAULT_LIMIT,
  };
}

const { windowMs, limit } = resolveAthenaChatRateLimitConfig(
  process.env.ATHENA_CHAT_RATE_LIMIT_WINDOW_MS,
  process.env.ATHENA_CHAT_RATE_LIMIT_MAX,
);

function athenaChatKey(req: Request): string {
  const authed = req as AuthedRequest;
  if (authed.auth?.orgId && authed.auth?.userId) {
    return `${authed.auth.orgId}:${authed.auth.userId}`;
  }
  const bearer = req.header("authorization");
  if (!bearer) return "unknown";
  return createHash("sha256").update(bearer).digest("hex");
}

function athenaChatRateLimitEnabled(): boolean {
  return process.env.ATHENA_CHAT_RATE_LIMIT_ENABLED === "true";
}

const tooMany = (_req: Request, res: Response) => {
  // Deployment contract: error responses carry requestId (the central
  // error handler is bypassed here, so include res.locals.requestId).
  res.status(429).json({
    error: "Too many Athena chat requests, try again later",
    ...(res.locals.requestId ? { requestId: res.locals.requestId } : {}),
  });
};

export const athenaChatRateLimit = rateLimit({
  windowMs,
  limit,
  keyGenerator: athenaChatKey,
  skip: () => !athenaChatRateLimitEnabled(),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many Athena chat requests, try again later" },
  handler: tooMany,
});

/** Test-only factory: same limiter shape, injectable store/budget/flag. */
export function createAthenaChatRateLimit(options: {
  windowMs?: number;
  limit?: number;
  store?: InstanceType<typeof MemoryStore>;
  enabled?: boolean;
} = {}) {
  const resolved = resolveAthenaChatRateLimitConfig(
    options.windowMs ?? windowMs,
    options.limit ?? limit,
  );
  return rateLimit({
    windowMs: resolved.windowMs,
    limit: resolved.limit,
    ...(options.store ? { store: options.store } : {}),
    keyGenerator: athenaChatKey,
    skip: () => !(options.enabled ?? athenaChatRateLimitEnabled()),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many Athena chat requests, try again later" },
    handler: tooMany,
  });
}
