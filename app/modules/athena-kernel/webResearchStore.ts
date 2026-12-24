// Athena web-research Slice S-B — production dependencies for
// webResearchService: org opt-in read, D4 usage read, org-scoped finding
// store, and generation-ledger attribution. Dark: constructing these deps
// enables nothing; the service still refuses unless the global flag and
// per-org opt-in are on, the corpus missed, and the budget gate passes.
// S-C wires this into the chat path (session actor already established by
// the controller, Fluid PR-4); until then no route reaches it.
//
// Every database touch runs in a short RLS session from the caller's actor
// (runInDatabaseTransaction) — the grounding wait itself never holds a
// transaction or pool connection.

import { Prisma } from "@prisma/client";
import type { AuthContext } from "../../backend/auth/context";
import { basePrisma, prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { createAthenaGenerationRecord } from "../athena-generation/store";
import { getAthenaOrganizationPolicy } from "./organizationPolicy";
import { getDailySpendStatus, getUtcDayWindow, parseDailySpendCapUsd } from "./spendCap";
import { GoogleGeminiWebResearchGroundingClient } from "./webResearchGrounding";
import {
  WEB_RESEARCH_TOOL_ID,
  type WebResearchDependencies,
  type WebResearchFinding,
  type WebResearchLedgerEntry,
  type WebResearchUsageToday,
} from "./webResearchService";

const GENERATION_RETENTION_DAYS = 90;

export function createProductionWebResearchDependencies(
  auth: AuthContext,
  env: NodeJS.ProcessEnv = process.env,
): WebResearchDependencies {
  return {
    grounding: new GoogleGeminiWebResearchGroundingClient(env),
    env,
    // Fail closed on identity mismatch: the opt-in is read for the
    // authenticated org only, never an org id supplied by a caller/tool.
    readOrgOptIn: async (orgId) => {
      if (orgId !== auth.orgId) return false;
      const policy = await getAthenaOrganizationPolicy(auth);
      return policy.allowWebResearch === true;
    },
    readUsageToday: async (orgId, now): Promise<WebResearchUsageToday> => {
      if (orgId !== auth.orgId) {
        // Impossible usage refuses at the budget gate (fail closed).
        return { orgSpentTodayUsd: Number.POSITIVE_INFINITY, researchSpentTodayUsd: 0, researchCountToday: 0 };
      }
      const { start, end } = getUtcDayWindow(now);
      const [daily, research] = await Promise.all([
        getDailySpendStatus({ orgId, capUsd: parseDailySpendCapUsd(env), now }),
        runInDatabaseTransaction(basePrisma, async () => {
          const rows = await prisma.$queryRaw<
            Array<{ research_count: bigint | number; research_spend_usd: Prisma.Decimal | number }>
          >(
            Prisma.sql`select research_count, research_spend_usd from public.athena_org_web_research_usage(${orgId}::uuid, ${start}, ${end})`,
          );
          const row = rows[0];
          return {
            researchCountToday: row ? Number(row.research_count) : 0,
            researchSpentTodayUsd:
              row == null
                ? 0
                : typeof row.research_spend_usd === "number"
                  ? row.research_spend_usd
                  : row.research_spend_usd.toNumber(),
          };
        }),
      ]);
      return { orgSpentTodayUsd: daily.spentUsd, ...research };
    },
    storeFinding: async (finding: WebResearchFinding, actorUserId: string): Promise<string> => {
      if (finding.orgId !== auth.orgId || actorUserId !== auth.userId) {
        throw new Error("Web research finding scope does not match the authenticated actor.");
      }
      return runInDatabaseTransaction(basePrisma, async (transaction) => {
        const row = await transaction.athenaWebResearchFinding.create({
          data: {
            orgId: finding.orgId,
            createdById: actorUserId,
            status: finding.status,
            questionClass: finding.questionClass,
            queryText: finding.query,
            claimText: finding.claim,
            label: finding.label,
            citationsJson: finding.citations as unknown as Prisma.InputJsonValue,
            retrievedAt: new Date(finding.retrievedAt),
            expiresAt: new Date(finding.expiresAt),
          },
          select: { id: true },
        });
        return row.id;
      });
    },
    recordLedger: async (entry: WebResearchLedgerEntry): Promise<void> => {
      if (entry.orgId !== auth.orgId || entry.actorUserId !== auth.userId) {
        throw new Error("Web research ledger scope does not match the authenticated actor.");
      }
      await createAthenaGenerationRecord({
        orgId: entry.orgId,
        actorUserId: entry.actorUserId,
        requestId: entry.requestId,
        traceId: entry.traceId,
        provider: "google",
        model: entry.model,
        providerVersion: entry.providerVersion,
        status: entry.status,
        failureCode: entry.failureCode,
        inputTokens: entry.inputTokens,
        outputTokens: entry.outputTokens,
        estimatedUsd: entry.estimatedUsd,
        latencyMs: entry.latencyMs,
        toolNames: [WEB_RESEARCH_TOOL_ID],
        // Attribution only — never the query, claim, or citations (raw
        // content stays in the finding row, not the spend ledger).
        provenance: { kind: "web_research", groundingQueryCount: entry.groundingQueryCount },
        retentionExpiresAt: new Date(Date.now() + GENERATION_RETENTION_DAYS * 24 * 60 * 60 * 1000),
        completedAt: new Date(),
      });
    },
  };
}
