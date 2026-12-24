import { Request, Response } from "express";
import { z } from "zod";
import { AuthService } from "../../modules/auth/service";
import { TotpService } from "../../modules/auth/totpService";
import { scheduleEmailAfterResponse } from "../../modules/email/service";
import { verifyAnyAuthToken } from "../auth/jwt";
import { extractBearerToken } from "../auth/bearer";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId, requireRoles } from "../requestContext";

const service = new AuthService();
const totpService = new TotpService();

const signupSchema = z
  .object({
    organizationName: z.string().trim().min(1).max(160),
    regionCode: z.string().trim().min(1).max(64).optional(),
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(200),
    fullName: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();

const bootstrapSchema = z
  .object({
    // Optional: only required to provision a brand-new organization. A
    // caller who already has an active membership is returned that
    // existing state regardless of whether this is present (see
    // AuthService.bootstrapSupabaseIdentity) — this lets the frontend
    // safely call bootstrap on every login, not just right after signup.
    organizationName: z.string().trim().min(1).max(160).optional(),
    regionCode: z.string().trim().min(1).max(64).optional(),
    fullName: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

const refreshSchema = z
  .object({
    refreshToken: z.string().min(1).max(512),
  })
  .strict();

const selectOrganizationSchema = z
  .object({
    orgId: z.string().uuid(),
  })
  .strict();

const requestResetSchema = z
  .object({
    email: z.string().trim().email().max(320),
  })
  .strict();

const resetPasswordSchema = z
  .object({
    token: z.string().min(1).max(512),
    password: z.string().min(8).max(200),
  })
  .strict();

const inviteSchema = z
  .object({
    email: z.string().trim().email().max(320),
    role: z.enum(["dispatcher", "technician"]),
  })
  .strict();

const loginTotpSchema = z
  .object({
    challengeToken: z.string().min(1).max(512),
    code: z.string().trim().min(6).max(32),
  })
  .strict();

const codeSchema = z.string().trim().min(6).max(32);
const passwordSchema = z.string().min(1).max(1024).optional();
const enrollStartSchema = z.object({ password: passwordSchema }).strict();
const enrollConfirmSchema = z.object({ code: codeSchema }).strict();
const replaceStartSchema = z.object({ password: passwordSchema, code: codeSchema }).strict();
const disableSchema = z.object({ password: passwordSchema, code: codeSchema }).strict();
const challengeVerifySchema = z.object({ code: codeSchema }).strict();
const orgPolicySchema = z
  .object({
    policy: z.enum(["optional", "required_privileged", "required_all"]),
    graceDays: z.number().int().min(0).max(90).optional(),
    password: passwordSchema,
    code: codeSchema.optional(),
  })
  .strict();

const acceptInviteSchema = z
  .object({
    token: z.string().min(1).max(512),
    password: z.string().min(8).max(200),
    fullName: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const authController = {
  async signup(req: Request, res: Response) {
    const input = signupSchema.parse(req.body);
    res.status(201).json(await service.signup(input));
  },
  async login(req: Request, res: Response) {
    const input = loginSchema.parse(req.body);
    res.json(await service.login(input));
  },
  async refresh(req: Request, res: Response) {
    res.json(await service.refresh(refreshSchema.parse(req.body)));
  },
  async bootstrap(req: Request, res: Response) {
    const input = bootstrapSchema.parse(req.body);
    const token = extractBearerToken(req.header("authorization"));
    if (!token) throw new ApiError(401, "Missing bearer token");

    const claims = await verifyAnyAuthToken(token);
    if (!claims.email) throw new ApiError(400, "Authenticated identity is missing an email address");

    res.status(201).json(
      await service.bootstrapSupabaseIdentity({
        organizationName: input.organizationName,
        regionCode: input.regionCode,
        fullName: input.fullName,
        authSubject: claims.sub,
        email: claims.email,
      })
    );
  },
  async requestPasswordReset(req: Request, res: Response) {
    const result = await service.requestPasswordReset(
      requestResetSchema.parse(req.body),
      (send) => scheduleEmailAfterResponse(res, send)
    );
    res.json(result);
  },
  async resetPassword(req: Request, res: Response) {
    res.json(await service.resetPassword(resetPasswordSchema.parse(req.body)));
  },
  async logout(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    await service.logout(auth.userId);
    res.status(204).send();
  },
  async invite(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner"]);
    const input = inviteSchema.parse(req.body);
    const result = await service.inviteTeamMember(
      {
        orgId: requireOrgId(req),
        invitedByUserId: auth.userId,
        email: input.email,
        role: input.role,
      },
      (send) => scheduleEmailAfterResponse(res, send)
    );
    res.status(201).json(result);
  },
  async acceptInvite(req: Request, res: Response) {
    res.status(201).json(await service.acceptInvite(acceptInviteSchema.parse(req.body)));
  },
  async loginTotp(req: Request, res: Response) {
    res.json(await service.loginTotp(loginTotpSchema.parse(req.body)));
  },
  async totpStatus(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(
      await totpService.getStatus(auth.userId, requireOrgId(req), auth.sessionId, auth.mfaVerified),
    );
  },
  async totpEnrollStart(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = enrollStartSchema.parse(req.body ?? {});
    res.json(await totpService.startEnrollment(auth.userId, requireOrgId(req), input.password));
  },
  async totpEnrollConfirm(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = enrollConfirmSchema.parse(req.body);
    res.json(
      await totpService.confirmEnrollment(auth.userId, requireOrgId(req), input.code, auth.sessionId),
    );
  },
  async totpReplaceStart(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = replaceStartSchema.parse(req.body);
    res.json(await totpService.startReplace(auth.userId, requireOrgId(req), input.password, input.code));
  },
  async totpDisable(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = disableSchema.parse(req.body);
    res.json(await totpService.disable(auth.userId, requireOrgId(req), input.password, input.code));
  },
  async totpRegenerateRecoveryCodes(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = disableSchema.parse(req.body);
    res.json(
      await totpService.regenerateRecoveryCodes(auth.userId, requireOrgId(req), input.password, input.code),
    );
  },
  async totpChallengeVerify(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = challengeVerifySchema.parse(req.body);
    res.json(
      await totpService.verifySessionChallenge(auth.userId, requireOrgId(req), auth.sessionId, input.code),
    );
  },
  async orgMfaPolicy(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = orgPolicySchema.parse(req.body);
    res.json(await totpService.setOrgPolicy(auth.userId, requireOrgId(req), input));
  },
  async listMemberships(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await service.listMemberships(auth.userId));
  },
  async selectOrganization(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const input = selectOrganizationSchema.parse(req.body);
    res.json(await service.selectOrganization(auth.userId, input.orgId, auth.mfaVerified));
  },
};
