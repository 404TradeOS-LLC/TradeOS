import { Prisma } from "../../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../../backend/auth/context";
import { ApiError } from "../../backend/middleware/errorHandler";
import { basePrisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { buildAthenaSecurityAuditEvent } from "../athena-audit/securityEvents";
import { createPrismaAthenaAuditStore } from "../athena-audit/store";

const key = "athenaOrganizationPolicy";
// Web-research Slice S-A: allowWebResearch is the per-org opt-in (default
// OFF). Stored policies written before S-A have no such field and must keep
// parsing — hence .default(false) on read. The write field is optional so
// existing clients (Settings drafts toggle) keep working and, critically,
// cannot silently reset an owner's web-research opt-in: an omitted field
// preserves the current value in updateAthenaOrganizationPolicy below.
const policySchema = z.object({
  version: z.literal(1),
  revision: z.number().int().positive(),
  allowModelDrafts: z.boolean(),
  allowWebResearch: z.boolean().default(false),
}).strict();

export const athenaOrganizationPolicyWriteSchema = z.object({
  version: z.literal(1),
  expectedRevision: z.number().int().nonnegative(),
  allowModelDrafts: z.boolean(),
  allowWebResearch: z.boolean().optional(),
}).strict();

export type AthenaOrganizationPolicy = z.infer<typeof policySchema>;

function readPolicy(settingsJson: Prisma.JsonValue | undefined): AthenaOrganizationPolicy {
  if (settingsJson === null || typeof settingsJson !== "object" || Array.isArray(settingsJson) || !(key in settingsJson)) {
    return { version: 1, revision: 0, allowModelDrafts: true, allowWebResearch: false };
  }
  const result = policySchema.safeParse(settingsJson[key]);
  if (!result.success) throw new ApiError(503, "Athena organization policy could not be read.");
  return result.data;
}

export function getAthenaOrganizationPolicy(auth: AuthContext): Promise<AthenaOrganizationPolicy> {
  return runInDatabaseTransaction(basePrisma, async (transaction) => {
    const settings = await transaction.organizationSettings.findUnique({
      where: { orgId: auth.orgId },
      select: { settingsJson: true },
    });
    return readPolicy(settings?.settingsJson);
  });
}

export function updateAthenaOrganizationPolicy(
  auth: AuthContext,
  input: z.infer<typeof athenaOrganizationPolicyWriteSchema>,
): Promise<AthenaOrganizationPolicy> {
  return runInDatabaseTransaction(basePrisma, async (transaction) => {
    // Same parent-row lock acquired by Workspace Settings and CRM.
    const locked = await transaction.$queryRaw<{ id: string }[]>`
      select id from organizations where id = ${auth.orgId}::uuid for update
    `;
    if (locked.length === 0) throw new ApiError(404, "Organization was not found.");

    const settings = await transaction.organizationSettings.findUnique({
      where: { orgId: auth.orgId },
      select: { settingsJson: true },
    });
    const prior = settings?.settingsJson;
    const current = readPolicy(prior);
    if (current.revision !== input.expectedRevision) {
      throw new ApiError(409, "Athena policy changed. Reload Settings and try again.");
    }

    const policy: AthenaOrganizationPolicy = {
      version: 1,
      revision: current.revision + 1,
      allowModelDrafts: input.allowModelDrafts,
      allowWebResearch: input.allowWebResearch ?? current.allowWebResearch,
    };
    const document = prior && typeof prior === "object" && !Array.isArray(prior) ? prior : {};
    const settingsJson = { ...document, [key]: policy } as Prisma.InputJsonValue;
    await transaction.organizationSettings.upsert({
      where: { orgId: auth.orgId },
      create: { orgId: auth.orgId, settingsJson },
      update: { settingsJson },
    });
    await createPrismaAthenaAuditStore(transaction).record(buildAthenaSecurityAuditEvent({
      eventType: "security_decision",
      organization: auth.orgId,
      actor: { userId: auth.userId, role: auth.role },
      outcome: "succeeded",
      metadata: {
        eventSource: "athena_organization_policy",
        decision: (policy.allowModelDrafts ? "allow_model_drafts" : "pause_model_drafts") +
          (policy.allowWebResearch ? "+allow_web_research" : ""),
        policyRevision: policy.revision,
      },
    }));
    return policy;
  });
}
