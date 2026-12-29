import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../db/client";
import { ApiError } from "../middleware/errorHandler";
import { CustomerPortalRequest } from "../middleware/customerPortal";
import { requireAuthContext, requireOrgId, requirePermissions } from "../requestContext";
import {
  PROJECT_MESSAGE_MAX_LENGTH,
  ProjectMessagesService,
  projectMessagingEnabled,
} from "../../modules/project-messages/service";

// In-app project messaging, dark behind PROJECT_MESSAGING_ENABLED: while
// off every endpoint 404s, so the surface does not exist for staff or
// portal sessions until enablement (notification channel + founder word).
const service = new ProjectMessagesService();

const sendSchema = z.object({
  body: z.string().trim().min(1).max(PROJECT_MESSAGE_MAX_LENGTH),
});

function requireMessagingEnabled() {
  if (!projectMessagingEnabled()) throw new ApiError(404, "Not found");
}

export const projectMessagesController = {
  async list(req: Request, res: Response) {
    requireMessagingEnabled();
    requirePermissions(req, ["crm.read"]);
    res.json(await service.listForStaff(requireOrgId(req), req.params.id));
  },

  async send(req: Request, res: Response) {
    requireMessagingEnabled();
    requirePermissions(req, ["crm.write"]);
    const auth = requireAuthContext(req);
    const { body } = sendSchema.parse(req.body ?? {});
    const author = await prisma.appUser.findFirst({
      where: { id: auth.userId },
      select: { fullName: true, email: true },
    });
    const message = await service.sendAsStaff({
      orgId: requireOrgId(req),
      userId: auth.userId,
      authorName: author?.fullName?.trim() || author?.email || "Your contractor",
      projectId: req.params.id,
      body,
    });
    res.status(201).json(message);
  },
};

export const portalProjectMessagesController = {
  async list(req: CustomerPortalRequest, res: Response) {
    requireMessagingEnabled();
    const portal = requirePortal(req);
    res.json(
      await service.listForPortalCustomer({
        orgId: portal.orgId,
        customerId: portal.customerId,
        projectId: req.params.id,
      })
    );
  },

  async send(req: CustomerPortalRequest, res: Response) {
    requireMessagingEnabled();
    const portal = requirePortal(req);
    const { body } = sendSchema.parse(req.body ?? {});
    const customer = await prisma.customer.findFirst({
      where: { id: portal.customerId, orgId: portal.orgId, deletedAt: null },
      select: { name: true },
    });
    if (!customer) throw new ApiError(404, "Customer not found");
    const message = await service.sendAsPortalCustomer({
      orgId: portal.orgId,
      customerId: portal.customerId,
      authorName: customer.name,
      projectId: req.params.id,
      body,
    });
    res.status(201).json(message);
  },
};

function requirePortal(req: CustomerPortalRequest) {
  if (!req.customerPortal) throw new ApiError(401, "Customer portal session is required");
  return req.customerPortal;
}
