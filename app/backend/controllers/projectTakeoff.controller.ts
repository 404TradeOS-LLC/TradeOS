import { Request, Response } from "express";
import { z } from "zod";
import { ProjectTakeoffService } from "../../modules/project-takeoff/service";
import { TAKEOFF_METHODS } from "../../modules/project-takeoff/calculation";
import { requireOrgId, requirePermissions } from "../requestContext";

const service = new ProjectTakeoffService();

const lineSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(200),
  method: z.enum(TAKEOFF_METHODS),
  inputs: z.object({
    lengthFt: z.coerce.number().positive().optional(),
    widthFt: z.coerce.number().positive().optional(),
    depthFt: z.coerce.number().positive().optional(),
    count: z.coerce.number().int().min(1).max(10000).optional(),
    runs: z.coerce.number().int().min(1).max(10000).optional(),
    quantity: z.coerce.number().positive().optional(),
    unit: z.string().trim().min(1).max(40).optional(),
  }),
  assemblyId: z.guid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const linesSchema = z.array(lineSchema).min(1).max(200);

function actor(req: Request, permissions: readonly ("crm.read" | "crm.write")[]) {
  const auth = requirePermissions(req, permissions);
  return { orgId: requireOrgId(req), userId: auth.userId };
}

export const projectTakeoffController = {
  async list(req: Request, res: Response) {
    res.json(await service.listByProject(actor(req, ["crm.read"]), req.params.projectId));
  },

  async getById(req: Request, res: Response) {
    res.json(await service.getById(actor(req, ["crm.read"]), req.params.projectId, req.params.takeoffId));
  },

  async create(req: Request, res: Response) {
    const schema = z.object({
      name: z.string().trim().min(1).max(160),
      lines: linesSchema,
      note: z.string().trim().max(1000).nullable().optional(),
    });
    const takeoff = await service.create(actor(req, ["crm.write"]), req.params.projectId, schema.parse(req.body));
    res.status(201).json(takeoff);
  },

  async addRevision(req: Request, res: Response) {
    const schema = z.object({
      lines: linesSchema,
      note: z.string().trim().max(1000).nullable().optional(),
    });
    res.json(
      await service.addRevision(
        actor(req, ["crm.write"]),
        req.params.projectId,
        req.params.takeoffId,
        schema.parse(req.body),
      ),
    );
  },

  async setStatus(req: Request, res: Response) {
    const schema = z.object({ status: z.enum(["draft", "reviewed"]) });
    const { status } = schema.parse(req.body);
    res.json(await service.setStatus(actor(req, ["crm.write"]), req.params.projectId, req.params.takeoffId, status));
  },

  async applyToEstimate(req: Request, res: Response) {
    const schema = z.object({
      estimateId: z.guid(),
      lineKeys: z.array(z.string().trim().min(1).max(64)).min(1).max(200).optional(),
    });
    const application = await service.applyToEstimate(
      actor(req, ["crm.write"]),
      req.params.projectId,
      req.params.takeoffId,
      schema.parse(req.body),
    );
    res.status(201).json(application);
  },
};
