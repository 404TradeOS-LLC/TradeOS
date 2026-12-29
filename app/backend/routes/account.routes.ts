import { Router } from "express";
import { authController } from "../controllers/auth.controller";
import { asyncHandler } from "../middleware/asyncHandler";
import { authIpRateLimit, authRateLimit } from "../middleware/authRateLimit";
import { totpStatusRateLimit } from "../middleware/totpStatusRateLimit";

export const accountRouter = Router();

accountRouter.post("/invites", asyncHandler(authController.invite));

/**
 * TOTP routes run WITHOUT databaseSession (mounted before it in
 * server.ts): the request-scoped transaction rolls back on any >=400
 * response, which would erase failed-attempt counters, lockouts, and
 * audit rows. TotpService opens its own auth-pool transactions with
 * explicit GUC binding, exactly like login/refresh/memberships.
 * requireAuth (global /api/v1) still applies, including the MFA gate
 * allowlist for these paths.
 */
export const totpRouter = Router();

// Status is an ordinary authenticated read (called on every sign-in and
// Security-page visit): it gets its own per-credential budget so it can
// never exhaust the shared IP-scoped auth budget login/refresh rely on.
// Mutating routes below keep the tight authRateLimit.
totpRouter.get("/2fa", totpStatusRateLimit, asyncHandler(authController.totpStatus));
totpRouter.post("/2fa/enroll/start", authIpRateLimit, authRateLimit, asyncHandler(authController.totpEnrollStart));
totpRouter.post("/2fa/enroll/confirm", authIpRateLimit, authRateLimit, asyncHandler(authController.totpEnrollConfirm));
totpRouter.post("/2fa/replace/start", authIpRateLimit, authRateLimit, asyncHandler(authController.totpReplaceStart));
totpRouter.post("/2fa/disable", authIpRateLimit, authRateLimit, asyncHandler(authController.totpDisable));
totpRouter.post(
  "/2fa/recovery-codes/regenerate",
  authIpRateLimit,
  authRateLimit,
  asyncHandler(authController.totpRegenerateRecoveryCodes),
);
totpRouter.post("/2fa/challenge/verify", authIpRateLimit, authRateLimit, asyncHandler(authController.totpChallengeVerify));
totpRouter.put("/2fa/policy", authIpRateLimit, authRateLimit, asyncHandler(authController.orgMfaPolicy));
