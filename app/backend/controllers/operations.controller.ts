import { Request, Response } from "express";
import { z } from "zod";
import { runWithSessionActor } from "../../db/requestSession";
import { getOperationsService } from "../../modules/operations/service";
import { OperatorError, type OperatorActor } from "../../modules/operations/types";
import { ApiError } from "../middleware/errorHandler";
import { requireOrgId, requireRoles } from "../requestContext";

// S077 operator controls. Explicit requireRoles(["owner","admin"]) — never
// requirePermissions (OR semantics) or requireOrgAdmin (admits dispatcher).
// The router mounts after requireAuth but before databaseSession: email
// dispatch and supplier re-runs open their own sessions and must not wait
// behind a request transaction holding the sole pool connection. The
// validated session actor is established here; tenant reads/writes open
// short RLS sessions from it inside the service.
function requireOperator(req: Request): OperatorActor {
  const auth = requireRoles(req, ["owner", "admin"]);
  const orgId = requireOrgId(req);
  return { userId: auth.userId, orgId, role: auth.role };
}

async function handle<T>(req: Request, res: Response, run: (actor: OperatorActor) => Promise<T>): Promise<void> {
  const actor = requireOperator(req);
  const auth = (req as Request & { auth: Parameters<typeof runWithSessionActor>[0] }).auth;
  try {
    const result = await runWithSessionActor(auth, () => run(actor));
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof OperatorError) {
      throw new ApiError(error.statusCode, error.message);
    }
    throw error;
  }
}

const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});
const emailQuery = pageQuery.extend({
  status: z.enum(["pending", "sending", "sent", "dead_letter"]).optional(),
});
const deliveryQuery = pageQuery.extend({
  status: z.enum(["pending", "succeeded", "failed", "dead_letter"]).optional(),
});
const jobRunQuery = pageQuery.extend({
  jobName: z.enum(["supplier-price-sync", "davis-bacon-sync"]).optional(),
});
const dispatchBody = z.object({ limit: z.number().int().min(1).max(500).optional() }).optional();

export const operationsController = {
  async listEmailOutbox(req: Request, res: Response): Promise<void> {
    const query = emailQuery.parse(req.query);
    await handle(req, res, (actor) => getOperationsService().listEmailOutbox(actor, query));
  },
  async dispatchEmailNow(req: Request, res: Response): Promise<void> {
    await handle(req, res, (actor) => getOperationsService().dispatchEmailNow(actor, req.params.id));
  },
  async markEmailReviewed(req: Request, res: Response): Promise<void> {
    await handle(req, res, (actor) => getOperationsService().markEmailReviewed(actor, req.params.id));
  },
  async listAthenaDeliveries(req: Request, res: Response): Promise<void> {
    const query = deliveryQuery.parse(req.query);
    await handle(req, res, (actor) => getOperationsService().listAthenaDeliveries(actor, query));
  },
  async listAthenaDeadLetters(req: Request, res: Response): Promise<void> {
    const query = pageQuery.parse(req.query);
    await handle(req, res, (actor) => getOperationsService().listAthenaDeadLetters(actor, query));
  },
  async getAthenaDeadLetter(req: Request, res: Response): Promise<void> {
    await handle(req, res, (actor) => getOperationsService().getAthenaDeadLetter(actor, req.params.id));
  },
  async replayAthenaDeadLetter(req: Request, res: Response): Promise<void> {
    await handle(req, res, (actor) => getOperationsService().replayAthenaDeadLetter(actor, req.params.id));
  },
  async dispatchAthenaNow(req: Request, res: Response): Promise<void> {
    const body = dispatchBody.parse(req.body ?? {});
    await handle(req, res, (actor) => getOperationsService().dispatchAthenaNow(actor, body?.limit));
  },
  async listJobRuns(req: Request, res: Response): Promise<void> {
    const query = jobRunQuery.parse(req.query);
    await handle(req, res, (actor) => getOperationsService().listJobRuns(actor, query));
  },
  async rerunSupplierSync(req: Request, res: Response): Promise<void> {
    await handle(req, res, (actor) => getOperationsService().rerunSupplierSync(actor));
  },
  async status(req: Request, res: Response): Promise<void> {
    await handle(req, res, async () => ({ mutationsEnabled: getOperationsService().mutationsEnabled() }));
  },
};
