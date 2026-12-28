import rateLimit, { type Store } from "express-rate-limit";
import { Request, Response } from "express";

// The legacy /admin UI POSTs are the one credential-accepting surface with
// no rate limit (Lane 8 sweep, Dec 26): they take a bearer token in the
// form body while unauthenticated, and every attempt pays JWT verification
// plus a membership-resolution database read. A dedicated IP-scoped budget
// (mirroring authRateLimit, but separate so probing /admin can never lock
// out login) blunts token probing and the per-attempt CPU/DB cost. GETs
// stay unlimited: they render a static shell/CSS with no credential work.
export function createAdminUiRateLimit(options?: {
  windowMs?: number;
  limit?: number;
  store?: Store;
}) {
  return rateLimit({
    windowMs:
      options?.windowMs ?? (Number(process.env.ADMIN_UI_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000),
    limit: options?.limit ?? (Number(process.env.ADMIN_UI_RATE_LIMIT_MAX) || 20),
    standardHeaders: true,
    legacyHeaders: false,
    ...(options?.store ? { store: options.store } : {}),
    handler: (_req: Request, res: Response) => {
      res.status(429).type("html").send("Too many attempts, try again later");
    },
  });
}

export const adminUiRateLimit = createAdminUiRateLimit();
