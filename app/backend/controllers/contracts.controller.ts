import { Request, Response } from "express";
import { z } from "zod";
import { ContractsService } from "../../modules/contracts/service";
import { sanitizeDownloadFilename } from "../../modules/documents/format";
import { requireAuthContext, requireOrgId } from "../requestContext";

const service = new ContractsService();

export const contractCreateSchema = z.object({
  proposalId: z.guid(),
  termsText: z.string().optional(),
}).strict();

export const contractSignSchema = z.object({
  signerName: z.string().min(1),
  signerEmail: z.string().email().optional(),
  signatureDataUrl: z.string().optional(),
  signatureIpReported: z.string().trim().max(120).optional(),
  signatureUserAgentReported: z.string().trim().max(512).optional(),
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
        // These values are explicitly client-reported because the web tier may
        // proxy the request and forwarding headers are not independently
        // attestable by this service.
        signatureIpReported: body.signatureIpReported ?? req.ip,
        signatureUserAgentReported: body.signatureUserAgentReported ?? req.get("user-agent") ?? undefined,
      })
    );
  },
  async void(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.json(await service.void(req.params.id, requireOrgId(req), auth.userId, auth.role));
  },
};
