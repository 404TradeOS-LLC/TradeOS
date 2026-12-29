import { Router } from "express";
import { authController } from "../controllers/auth.controller";
import { asyncHandler } from "../middleware/asyncHandler";
import { authIpRateLimit, authRateLimit } from "../middleware/authRateLimit";
import { membershipsRateLimit } from "../middleware/membershipsRateLimit";
import { requireAuth } from "../middleware/auth";
import { databaseSession } from "../middleware/databaseSession";

export const authRouter = Router();

authRouter.post("/signup", authIpRateLimit, authRateLimit, asyncHandler(authController.signup));
authRouter.post("/login", authIpRateLimit, authRateLimit, asyncHandler(authController.login));
authRouter.post("/login/totp", authIpRateLimit, authRateLimit, asyncHandler(authController.loginTotp));
authRouter.post("/refresh", authIpRateLimit, authRateLimit, asyncHandler(authController.refresh));
authRouter.post("/bootstrap", authIpRateLimit, authRateLimit, asyncHandler(authController.bootstrap));
authRouter.post("/password-reset/request", authIpRateLimit, authRateLimit, asyncHandler(authController.requestPasswordReset));
authRouter.post("/password-reset/confirm", authIpRateLimit, authRateLimit, asyncHandler(authController.resetPassword));
authRouter.post("/logout", authIpRateLimit, authRateLimit, requireAuth, databaseSession, asyncHandler(authController.logout));
// Workspace switching deliberately runs WITHOUT databaseSession: the
// service methods open their own transactions (listMemberships /
// selectOrganization / issueSession each call basePrisma.$transaction
// directly), and databaseSession would hold the pooler's single
// connection (connection_limit=1) for the whole request, so the nested
// acquisition would time out and the shell would hide the switcher.
// The methods are self-contained — they set their own login_lookup /
// user_id / org_id flags inside their transactions, exactly like
// login / refresh / bootstrap, which also run without databaseSession.
// Do not add databaseSession here; use runInDatabaseTransaction if
// these methods ever need to share a request transaction.
authRouter.get("/memberships", membershipsRateLimit, requireAuth, asyncHandler(authController.listMemberships));
authRouter.post("/select-organization", authIpRateLimit, authRateLimit, requireAuth, asyncHandler(authController.selectOrganization));
authRouter.post("/invites/accept", authIpRateLimit, authRateLimit, asyncHandler(authController.acceptInvite));
