import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { customersController, projectFilesController, projectsController, siteVisitsController } from "../controllers/projects.controller";
import { projectTasksController } from "../controllers/projectTasks.controller";
import { projectMessagesController } from "../controllers/projectMessages.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Deprecated compatibility surface only.
// The mounted customer CRM API lives in crm.routes.ts and is the canonical
// backend surface for /api/v1/customers. Keep this router unmounted until the
// legacy controller code is removed in a dedicated cleanup sprint.

// Same UUID path-param gate as jobs/expenses/crew-groups/invoices/proposals
// routes (#1427): a malformed ID (e.g. /undefined) is a client error —
// reject with the central Zod 400 before it reaches Prisma's UUID column
// and falls through to a generic 500.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const customersRouter = Router();
customersRouter.param("id", uuidPathParam);
customersRouter.get("/", asyncHandler(customersController.list));
customersRouter.post("/", asyncHandler(customersController.create));
customersRouter.get("/:id", asyncHandler(customersController.getById));
customersRouter.patch("/:id", asyncHandler(customersController.update));
customersRouter.delete("/:id", asyncHandler(customersController.remove));

export const projectsRouter = Router();
projectsRouter.param("id", uuidPathParam);
projectsRouter.param("siteVisitId", uuidPathParam);
projectsRouter.param("fileId", uuidPathParam);
projectsRouter.param("taskId", uuidPathParam);
projectsRouter.get("/assigned-job-tasks", asyncHandler(projectTasksController.listByAssignedJobs));
projectsRouter.get("/tasks", asyncHandler(projectTasksController.listByOrganization));
projectsRouter.get("/site-visits", asyncHandler(siteVisitsController.listByOrganization));
projectsRouter.get("/", asyncHandler(projectsController.list));
projectsRouter.post("/", asyncHandler(projectsController.create));
projectsRouter.get("/:id", asyncHandler(projectsController.getById));
projectsRouter.patch("/:id", asyncHandler(projectsController.update));
projectsRouter.post("/:id/qualify", asyncHandler(projectsController.qualify));
// In-app project messaging (dark behind PROJECT_MESSAGING_ENABLED; 404 off).
projectsRouter.get("/:id/messages", asyncHandler(projectMessagesController.list));
projectsRouter.post("/:id/messages", asyncHandler(projectMessagesController.send));
projectsRouter.patch("/:id/status", asyncHandler(projectsController.updateStatus));
projectsRouter.get("/:id/site-visits", asyncHandler(siteVisitsController.listByProject));
projectsRouter.post("/:id/site-visits", asyncHandler(siteVisitsController.create));
projectsRouter.patch("/:id/site-visits/:siteVisitId", asyncHandler(siteVisitsController.update));
projectsRouter.get("/:id/files", asyncHandler(projectFilesController.listByProject));
projectsRouter.post("/:id/files", asyncHandler(projectFilesController.create));
projectsRouter.delete("/:id/files/:fileId", asyncHandler(projectFilesController.remove));
projectsRouter.get("/:id/task-assignees", asyncHandler(projectTasksController.listTaskAssignees));
projectsRouter.get("/:id/tasks", asyncHandler(projectTasksController.listByProject));
projectsRouter.post("/:id/tasks", asyncHandler(projectTasksController.create));
projectsRouter.patch("/:id/tasks/:taskId", asyncHandler(projectTasksController.update));
projectsRouter.patch("/:id/tasks/:taskId/status", asyncHandler(projectTasksController.updateStatus));
projectsRouter.delete("/:id/tasks/:taskId", asyncHandler(projectTasksController.remove));
