// Real-service wiring for the S094 Today bootstrap aggregate. Every
// loader calls the same service method (with the same filters) the
// individual endpoint loadTodayData fires today calls, inside the
// caller's request-scoped RLS transaction (databaseSession). Sections
// run sequentially under savepoints: a failed section rolls back to
// its savepoint so the shared transaction stays usable for the rest,
// preserving Today's per-source independent-failure rendering.
import { randomUUID } from "node:crypto";
import type { AuthContext } from "../../backend/auth/context";
import { getRequestDatabaseClient } from "../../db/requestSession";
import { getAthenaFlags } from "../athena-kernel/flags";
import { AthenaApprovalService } from "../athena-approvals/service";
import { EstimateEngineService } from "../estimate-engine/service";
import { InvoicesService } from "../invoices/service";
import { JobsService } from "../jobs/service";
import { PaymentTermsService } from "../payment-terms/service";
import { ProjectTasksService } from "../project-tasks/service";
import { ProposalsService } from "../proposals/service";
import { OrganizationSettingsService } from "../settings/service";
import {
  aggregateTodayBootstrap,
  type SectionRunner,
} from "./aggregate";

const settingsService = new OrganizationSettingsService();
const jobsService = new JobsService();
const projectTasksService = new ProjectTasksService();
const proposalsService = new ProposalsService();
const estimateEngineService = new EstimateEngineService();
const paymentTermsService = new PaymentTermsService();
const invoicesService = new InvoicesService();
const athenaApprovalService = new AthenaApprovalService();

/**
 * Savepoint-isolate one section inside the ambient request
 * transaction (precedent: athena-events/store.ts). Without an ambient
 * transaction (unit tests, non-HTTP callers) the section just runs.
 */
export const runTodaySectionWithSavepoint: SectionRunner = async (name, run) => {
  const transaction = getRequestDatabaseClient();
  if (!transaction) return run();
  const savepoint = `today_bootstrap_${name.replace(/[^a-z0-9_]/gi, "_")}_${randomUUID().replace(/-/g, "")}`;
  await transaction.$executeRawUnsafe(`SAVEPOINT "${savepoint}"`);
  try {
    const result = await run();
    await transaction.$executeRawUnsafe(`RELEASE SAVEPOINT "${savepoint}"`);
    return result;
  } catch (error) {
    await transaction.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT "${savepoint}"`);
    throw error;
  }
};

export async function getTodayBootstrap(
  auth: AuthContext,
  options: { includeRecentUnsigned?: boolean } = {},
) {
  const orgId = auth.orgId;
  return aggregateTodayBootstrap(
    { userId: auth.userId, orgId, role: auth.role },
    {
      settings: async () => ({
        ...(await settingsService.getSettings(orgId, auth)),
        writeContractVersion: 2,
      }),
      dispatchSummary: () => jobsService.getDispatchSummary(orgId, auth),
      jobsPage: (filters) =>
        jobsService.list({
          orgId,
          auth,
          scheduledFrom: filters.scheduledFrom
            ? new Date(filters.scheduledFrom)
            : undefined,
          scheduledTo: filters.scheduledTo
            ? new Date(filters.scheduledTo)
            : undefined,
          needsAttention: filters.needsAttention,
          page: filters.page,
          pageSize: filters.pageSize,
        }),
      assignedJobTasks: async (limit) => {
        const tasks = await projectTasksService.listByAssignedJobs({
          orgId,
          userId: auth.userId,
          limit,
        });
        // Same canUpdateStatus decoration as the endpoint controller.
        return tasks.map((task) => ({
          ...task,
          canUpdateStatus:
            auth.role === "technician" && task.assignedUserId === auth.userId,
        }));
      },
      organizationProjectTasks: (limit) =>
        projectTasksService.listByOrganization({
          orgId,
          limit,
          includeCompleted: false,
        }),
      proposalQueue: (filters) =>
        proposalsService.listOrganizationQueue({ orgId, ...filters }),
      estimateQueue: (filters) =>
        estimateEngineService.listOrganizationQueue({
          orgId,
          statuses: filters.statuses,
          limit: filters.limit,
        }),
      dueBillingMilestones: (limit) =>
        paymentTermsService.listDueMilestones(orgId, limit),
      invoiceQueue: (filters) =>
        invoicesService.listOrganizationQueue({ orgId, ...filters }),
      athenaApprovals: (filters) =>
        athenaApprovalService.list({ organizationId: orgId, ...filters }),
      scheduleConflicts: (filters) =>
        jobsService.getScheduleConflicts({
          orgId,
          actor: auth,
          scheduledFrom: new Date(filters.scheduledFrom),
          scheduledTo: new Date(filters.scheduledTo),
        }),
    },
    {
      includeRecentUnsigned: options.includeRecentUnsigned,
      athenaEnabled: getAthenaFlags().kernelEnabled,
    },
    runTodaySectionWithSavepoint,
  );
}
