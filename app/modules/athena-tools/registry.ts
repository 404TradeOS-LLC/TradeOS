import { createAthenaToolRegistry } from "../athena-tool-registry/registry";
import type { AthenaToolRegistry } from "../athena-tool-registry/registry";

// A12 Business Tool Rollout (docs/athena/roadmap/
// A12-business-tool-rollout-implementation-plan.md). This is the first
// production tool-registration module - A2's registry previously had zero
// production tools registered (only tests/contract-kit built ad hoc
// registries; see athena-kernel/service.ts's `toolRegistry` module comment).
// Every A12 tool factory takes its application-service dependencies
// explicitly (never a global locator) so this module is the single place
// production wiring happens - each factory is otherwise fully unit-testable
// with fake deps, as every existing contract test in this codebase already
// does.
//
// Deliberately does not call assertValidToolDefinition() itself -
// createAthenaToolRegistry().register() already performs that single
// authoritative runtime check (see athena-tool-sdk/defineTool.ts's module
// comment on why a second copy is never introduced).

import { CrmService } from "../crm/service";
import {
  TransactionalCrewGroupsService,
  TransactionalEstimateEngineService,
  TransactionalJobsService,
} from "../athena-events/transactionalPublishers";
import { InvoicesService } from "../invoices/service";
import { ProjectTasksService } from "../project-tasks/service";
import { CostDatabaseService } from "../cost-database/service";
import { AssembliesDatabaseService } from "../assemblies-database/service";

import { createEstimateCreateTool } from "./estimator/createEstimate.tool";
import { createStatedTotalEstimateTool } from "./estimator/createStatedTotalEstimate.tool";
import { createEstimateUpdateTool } from "./estimator/updateEstimate.tool";
import { createEstimateAnalyzeTool } from "./estimator/analyzeEstimate.tool";
import { createEstimateCompareTool } from "./estimator/compareEstimates.tool";
import { createCrewPlanAdjustTool, createCrewPlanReadTool } from "./estimator/crewPlan.tool";

import { createScheduleJobTool } from "./dispatcher/scheduleJob.tool";
import { createAssignTechnicianTool } from "./dispatcher/assignTechnician.tool";
import { createOptimizeDayTool } from "./dispatcher/optimizeDay.tool";
import { createActiveJobsTool } from "./dispatcher/activeJobs.tool";
import { createWeatherImpactTool } from "./dispatcher/weatherImpact.tool";

import { createAssignCrewTool } from "./scheduling/assignCrew.tool";

import { createCustomerSearchTool } from "./office/searchCustomers.tool";
import { createCustomerSummarizeTool } from "./office/summarizeCustomer.tool";
import { createFollowUpCreateTool } from "./office/createFollowUp.tool";
import { createInvoicePrepareTool } from "./office/prepareInvoice.tool";

import { createJobContextTool } from "./field/jobContext.tool";
import { createJobUpdateStatusTool } from "./field/updateJobStatus.tool";
import { createJobAddNoteTool } from "./field/addJobNote.tool";
import { createJobRecommendationTool } from "./field/createRecommendation.tool";

import { createCostbookLookupTool } from "./costbook/lookup.tool";
import { createCostbookCodeReferencesTool } from "./costbook/codeReferences.tool";
import { createCostbookAnalyzeMarginTool } from "./costbook/analyzeMargin.tool";
import { createCostbookRecommendPriceTool } from "./costbook/recommendPrice.tool";
import { createWebResearchTool } from "./research/webResearch.tool";
import { createWebResearchDependenciesForScope } from "../athena-kernel/webResearchStore";

import { createFormulaTool } from "./calculator/formula.tool";

export function createProductionAthenaToolRegistry(): AthenaToolRegistry {
  const registry = createAthenaToolRegistry();

  const crm = new CrmService();
  const estimateEngine = new TransactionalEstimateEngineService();
  const jobs = new TransactionalJobsService();
  const crewGroups = new TransactionalCrewGroupsService();
  const invoices = new InvoicesService();
  const projectTasks = new ProjectTasksService();
  const costDatabase = new CostDatabaseService();
  const assembliesDatabase = new AssembliesDatabaseService();

  const tools = [
    createEstimateCreateTool({ estimateEngine }),
    createStatedTotalEstimateTool({ estimateEngine }),
    createEstimateUpdateTool({ estimateEngine }),
    createEstimateAnalyzeTool({ estimateEngine }),
    createEstimateCompareTool({ estimateEngine }),
    // Crew Plan tools (deferred from #1841): registered dark behind
    // ESTIMATE_CREW_PLAN_ENABLED via requiredFeatureFlags; internal only.
    createCrewPlanReadTool({ estimateEngine }),
    createCrewPlanAdjustTool({ estimateEngine }),

    createScheduleJobTool({ jobs }),
    createAssignTechnicianTool({ jobs }),
    createOptimizeDayTool({ jobs }),
    createActiveJobsTool({ jobs }),
    createWeatherImpactTool(),

    createAssignCrewTool({ crewGroups }),

    createCustomerSearchTool({ crm }),
    createCustomerSummarizeTool({ crm }),
    createFollowUpCreateTool({ projectTasks }),
    createInvoicePrepareTool({ estimateEngine, invoices }),

    createJobContextTool({ jobs }),
    createJobUpdateStatusTool({ jobs }),
    createJobAddNoteTool({ crm }),
    createJobRecommendationTool({ jobs }),

    createCostbookLookupTool({ costDatabase, assembliesDatabase }),
    createCostbookCodeReferencesTool(),
    createCostbookAnalyzeMarginTool({ costDatabase }),
    createCostbookRecommendPriceTool({ costDatabase }),

    // Q3 web research (Slice S-C): registered dark. Its required feature
    // flag is only passed to discovery/execution while
    // ATHENA_WEB_RESEARCH_ENABLED is on (athenaToolFeatureFlags), and the
    // service additionally refuses without per-org opt-in, a corpus miss,
    // and an atomic D4 budget reservation. Registration alone spends
    // nothing and surfaces nothing.
    createWebResearchTool({ resolveDependencies: createWebResearchDependenciesForScope }),
    // Formula registry (31 Billy-approved definitions): registered DARK.
    // requiredFeatureFlags + ATHENA_FORMULA_REGISTRY_ENABLED (default
    // OFF) keep it undiscoverable/dispatch-blocked/refusing, and no
    // planner intent routes to it yet. Staging proof + Billy's word
    // precede any enablement; rollback is flag-off.
    createFormulaTool(),
  ];

  for (const tool of tools) {
    registry.register(tool);
  }

  return registry;
}
