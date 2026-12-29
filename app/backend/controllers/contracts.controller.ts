import { Request, Response } from "express";
import { z } from "zod";
import { ContractsService } from "../../modules/contracts/service";
import { sanitizeDownloadFilename } from "../../modules/documents/format";
import { isValidSignatureDataUrl } from "../../modules/proposals/signatureValidation";
import { requireAuthContext, requireOrgId } from "../requestContext";

const service = new ContractsService();

export const contractCreateSchema = z.object({
  proposalId: z.guid(),
  termsText: z.string().optional(),
}).strict();

// Staff sign is governed in-person signing: typed name, drawn
// signature, and an explicit customer-present attestation. No staff
// IP/user-agent is accepted or recorded as the signer's. Strict per
// the #1709 money-router schemas.
export const contractSignSchema = z.object({
  signerName: z.string().trim().min(1).max(200),
  signerEmail: z.string().email().optional(),
  signatureDataUrl: z
    .string()
    .max(2_000_000)
    .refine(isValidSignatureDataUrl, { message: "A drawn signature is required" }),
  customerPresentAttested: z.literal(true, {
    message: "Attest that the customer is present and signing in person",
  }),
}).strict();

const voidSchema = z.object({
  reason: z.string().trim().min(3).max(500),
}).strict();

export const contractsController = {
  async listByProject(req: Request, res: Response) {
    res.json(await service.listByProject(req.params.projectId, requireOrgId(req)));
  },
  async getById(req: Request, res: Response) {
    res.json(await service.getById(req.params.id, requireOrgId(req)));
  },
  async create(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res
      .status(201)
      .json(await service.create({ ...contractCreateSchema.parse(req.body), orgId: requireOrgId(req), actorUserId: auth.userId, actorRole: auth.role }));
  },
  async getPdf(req: Request, res: Response) {
    const doc = await service.getPdf(req.params.id, requireOrgId(req));
    res.setHeader("Content-Type", doc.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${sanitizeDownloadFilename(doc.filename)}"`);
    res.send(doc.buffer);
  },
  async sign(req: Request, res: Response) {
    const body = contractSignSchema.parse(req.body);
    const auth = requireAuthContext(req);
    res.json(
      await service.sign(req.params.id, {
        ...body,
        orgId: requireOrgId(req),
        actorUserId: auth.userId,
        actorRole: auth.role,
      })
    );
  },
  async void(req: Request, res: Response) {
    const { reason } = voidSchema.parse(req.body);
    const auth = requireAuthContext(req);
    res.json(await service.void(req.params.id, requireOrgId(req), auth.userId, auth.role, reason));
  },
};
