import type { Request, Response } from "express";
import { z } from "zod";
import {
  isAssemblyAdvisoryEnabled,
  suggestCatalogAssembliesForTakeoffLine,
} from "../../modules/athena-assembly-advisory/advisory";
import { ProjectTakeoffService } from "../../modules/project-takeoff/service";
import { ApiError } from "../middleware/errorHandler";
import { requireOrgId, requirePermissions } from "../requestContext";

// Issue #518 Athena assembly advisory: ask-first catalog suggestions for
// one stored takeoff line. Dark behind ATHENA_ASSEMBLY_ADVISORY_ENABLED
// (404 while off, same posture as ATHENA_CONVERSATIONS_ENABLED). Behind
// databaseSession RLS like the rest of athenaRouter; the takeoff read is
// tenant-scoped through ProjectTakeoffService. Read-only: this handler
// installs, maps, prices, and writes nothing — acceptance runs the
// existing reviewed Costbook install + S065 application flows.
const takeoffService = new ProjectTakeoffService();

const advisorySchema = z
  .object({
    projectId: z.guid(),
    takeoffId: z.guid(),
    lineKey: z.string().trim().min(1).max(64),
    query: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export const athenaAssemblyAdvisoryController = {
  async takeoffLineSuggestions(req: Request, res: Response) {
    if (!isAssemblyAdvisoryEnabled()) {
      throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
    }
    const auth = requirePermissions(req, ["crm.read"]);
    const actor = { orgId: requireOrgId(req), userId: auth.userId };
    const input = advisorySchema.parse(req.body);
    const takeoff = await takeoffService.getById(actor, input.projectId, input.takeoffId);
    const current = takeoff.revisions.find(
      (revision) => revision.revision === takeoff.currentRevision,
    );
    const line = current?.lines.find((candidate) => candidate.key === input.lineKey);
    if (!line) {
      throw new ApiError(
        404,
        `Takeoff line "${input.lineKey}" not found on revision ${takeoff.currentRevision}`,
      );
    }
    res.json(
      suggestCatalogAssembliesForTakeoffLine(line, {
        query: input.query,
        limit: input.limit,
      }),
    );
  },
};
