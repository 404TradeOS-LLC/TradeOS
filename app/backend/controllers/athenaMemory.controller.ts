import type { Request, Response } from "express";
import { normalizeRole } from "../../domain";
import { createAthenaMemoryService } from "../../modules/athena-memory/service";
import { detectSecrets } from "../../modules/athena-security/secretProtection";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId } from "../requestContext";

const memoryService = createAthenaMemoryService();
const PERSONAL_MEMORY_LIMIT = 50;

function redactMemoryField<T>(value: T): T | string {
  return detectSecrets(value).detected ? "[redacted]" : value;
}

export const athenaMemoryController = {
  async listPersonal(req: Request, res: Response): Promise<void> {
    const auth = requireAuthContext(req);
    const orgId = requireOrgId(req);
    if (auth.orgId !== orgId) throw new ApiError(403, "Workspace access is required");

    const records = await memoryService.list({
      actor: { orgId, userId: auth.userId, role: normalizeRole(auth.role) },
      orgId,
      subjectId: auth.userId,
      scope: "user",
      limit: PERSONAL_MEMORY_LIMIT + 1,
    });

    res.set("Cache-Control", "private, no-store");
    res.json({
      memories: records.slice(0, PERSONAL_MEMORY_LIMIT).map((record) => ({
        id: record.id,
        kind: redactMemoryField(record.kind),
        value: redactMemoryField(record.value),
        sourceKind: redactMemoryField(record.source.kind),
        updatedAt: record.updatedAt,
        expiresAt: record.retention.expiresAt ?? null,
      })),
      hasMore: records.length > PERSONAL_MEMORY_LIMIT,
    });
  },
};
