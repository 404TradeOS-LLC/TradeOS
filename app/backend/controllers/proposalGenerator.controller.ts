import { Request, Response } from "express";
import { z } from "zod";
import { ProposalGeneratorService } from "../../modules/proposal-generator/service";
import { sanitizeDownloadFilename } from "../../modules/documents/format";
import { requireOrgId } from "../requestContext";

const service = new ProposalGeneratorService();

export const proposalGeneratorController = {
  async generate(req: Request, res: Response) {
    const schema = z.object({
      companyName: z.string().optional(),
      showLineItemDetail: z.boolean().optional(),
      includeCover: z.boolean().optional(),
      // Cover picture by stored reference only ({projectId, fileId});
      // strict: a URL/path key is refused, never fetched (#870).
      coverImageRef: z.object({
        projectId: z.string().uuid(),
        fileId: z.string().uuid(),
      }).strict().optional(),
      termsAndConditions: z.string().optional(),
    });
    const body = schema.parse(req.body ?? {});
    const doc = await service.generateProposal({ estimateId: req.params.id, orgId: requireOrgId(req), ...body });
    res.setHeader("Content-Type", doc.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${sanitizeDownloadFilename(doc.filename)}"`);
    res.send(doc.buffer);
  },
};
