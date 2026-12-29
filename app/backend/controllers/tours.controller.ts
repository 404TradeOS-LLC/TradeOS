import { Request, Response } from "express";
import { z } from "zod";
import { TourService } from "../../modules/tours/service";
import { requireAuthContext } from "../requestContext";

const service = new TourService();

const saveProgressSchema = z.object({
  status: z.enum(["in_progress", "dismissed"]).optional(),
  currentStep: z.string().min(1).max(64).optional(),
});

/**
 * S101 guided first-run tour state. Every handler acts only on the
 * authenticated user's own row in their active org — orgId/userId come
 * from the session, never from the request body. Any org member may use
 * the tour (including technician/viewer roles, who lack crm.write): the
 * state is personal orientation progress, and forced RLS scopes the row
 * to org + user regardless of role.
 */
export const toursController = {
  async getState(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.status(200).json({ state: await service.getState(auth.orgId, auth.userId) });
  },

  async saveProgress(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const body = saveProgressSchema.parse(req.body ?? {});
    res.status(200).json({ state: await service.saveProgress(auth.orgId, auth.userId, body) });
  },

  async skip(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.status(200).json({ state: await service.skip(auth.orgId, auth.userId) });
  },

  async complete(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.status(200).json({ state: await service.complete(auth.orgId, auth.userId) });
  },

  async relaunch(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    res.status(200).json({ state: await service.relaunch(auth.orgId, auth.userId) });
  },
};
