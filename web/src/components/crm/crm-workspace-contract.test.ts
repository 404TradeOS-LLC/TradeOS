import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("CRM composes existing organization reads instead of creating a parallel CRM store", async () => {
  const page = await readSource("../../app/(app)/crm/page.tsx");
  const loader = await readSource("../../lib/customer-page-load.ts");
  const overview = await readSource("./crm-overview.tsx");

  // The five reads still come from the existing organization APIs; they are
  // now wired through the bounded loader (one shared timeout signal) rather
  // than called bare, so the page degrades instead of hanging on a stall.
  assert.match(page, /loadCrmPageData\(token/);
  assert.match(page, /listProjects\(authToken, \{ signal \}\)/);
  assert.match(page, /listCustomers\(authToken, \{ signal \}\)/);
  assert.match(page, /listOrganizationProjectTasks\(authToken/);
  assert.match(page, /listProposalQueue\(authToken/);
  assert.match(page, /eventType: "site_visit\.created"/);
  assert.match(loader, /Promise\.allSettled/);
  assert.match(overview, /No parallel CRM stage is stored/);
  assert.match(overview, /CRM is an operating view over Customers, Projects, Project Tasks, Site Visits, and Proposals/);
});

test("CRM pipeline derives milestones from canonical Project Site Visit and Proposal state", async () => {
  const overview = await readSource("./crm-overview.tsx");
  const model = await readSource("./crm-pipeline-model.ts");
  const page = await readSource("../../app/(app)/crm/page.tsx");

  // The status→lane mapping lives in one tested model (#1397); the
  // overview only renders its lanes.
  assert.match(overview, /buildPipelineLanes\(projects, proposals, siteVisitProjectIds\)/);
  assert.match(model, /projectStatus === "awarded"/);
  assert.match(model, /projectStatus !== "lead" && projectStatus !== "estimating"/);
  assert.match(model, /proposalStatus === "sent" \|\| proposalStatus === "viewed"/);
  assert.match(model, /label: "Qualified"/);
  assert.match(model, /qualifiedAt/);
  assert.match(overview, /grid-cols-6/);
  assert.match(model, /label: "Ready to Estimate"/);
  assert.match(model, /label: "Proposal Sent"/);
  // Capped derivation reads must disclose partial coverage, not silently
  // misclassify projects into an earlier lane.
  assert.match(page, /most recently updated proposals of/);
  assert.match(page, /100 most recent site visits/);
});

test("CRM follow-ups remain Project Tasks and navigation exposes the first-class route", async () => {
  const page = await readSource("../../app/(app)/crm/page.tsx");
  const overview = await readSource("./crm-overview.tsx");
  const nav = await readSource("../shared/app-nav.tsx");
  const proxy = await readSource("../../proxy.ts");

  assert.match(page, /includeCompleted: false/);
  assert.match(overview, /Existing incomplete Project Tasks due next/);
  assert.match(overview, /href=\{\`\/projects\/\$\{task\.projectId\}\?tab=tasks\`\}/);
  // Merged nav (Dec 27 audit §8): one Customers entry on the CRM landing,
  // no second /customers nav link, directory embedded on the landing.
  assert.match(nav, /href: "\/crm", label: "Customers"/);
  assert.doesNotMatch(nav, /href: "\/customers", label:/);
  assert.match(page, /<CustomerDirectory customers=\{customers\} \/>/);
  assert.match(page, /id="customers"/);
  assert.match(proxy, /"\/crm\/:path\*"/);
});

test("CRM overview degrades individual data sources without hiding healthy sources", async () => {
  const page = await readSource("../../app/(app)/crm/page.tsx");

  assert.match(page, /Projects are temporarily unavailable/);
  assert.match(page, /Customers are temporarily unavailable/);
  assert.match(page, /Follow-ups are temporarily unavailable/);
  assert.match(page, /Proposal pipeline status is temporarily unavailable/);
  assert.match(page, /Site-visit milestones are temporarily unavailable/);
});

test("CRM keeps every loaded pipeline record reachable and identifies follow-up ownership", async () => {
  const overview = await readSource("./crm-overview.tsx");

  assert.match(overview, /stageProjects\.slice\(5\)\.map/);
  assert.match(overview, /stageProjects\.map\(\(project\) =>/);
  assert.match(overview, /Show \{stageProjects\.length - 5\} more/);
  assert.match(overview, /task\.assignedTo \? `Assigned to/);
  assert.match(overview, /\?tab=tasks/);
  assert.match(overview, /Open awarded Project/);
  assert.doesNotMatch(overview, /followUps[^;]*\.slice\(0, 5\)/s);
});

test("in-card pipeline actions stay dark and execute real lifecycle endpoints", async () => {
  const page = await readSource("../../app/(app)/crm/page.tsx");
  const overview = await readSource("./crm-overview.tsx");
  const action = await readSource("../../app/actions/crm-pipeline.ts");
  const model = await readSource("../../lib/crm-pipeline-card-actions.ts");

  // Dark by default with a host-independent production fence; the role
  // read (and therefore any card control) exists only behind the flag.
  assert.match(model, /CRM_PIPELINE_CARD_ACTIONS_ENABLED !== "true"/);
  assert.match(model, /VERCEL_ENV === "production"/);
  assert.match(model, /TRADEOS_ENVIRONMENT === "production"/);
  assert.match(page, /isCrmPipelineCardActionsEnabled\(\)/);
  assert.match(page, /hasPermission\(settings\.currentRole, "crm\.write"\)/);
  assert.match(overview, /pipelineCardActionsEnabled = false/);
  assert.match(overview, /canActOnPipeline = false/);

  // Move preview before commit, then the existing lifecycle endpoints —
  // never a stored CRM stage, a customer send, or a money movement.
  assert.match(overview, /action\.preview/);
  assert.match(action, /isCrmPipelineCardActionsEnabled\(\)/);
  assert.match(action, /\/api\/v1\/projects\/\$\{projectId\}\/qualify/);
  assert.match(action, /\/api\/v1\/projects\/\$\{projectId\}\/status/);
  assert.match(action, /\/api\/v1\/estimates/);
  assert.match(action, /\/api\/v1\/projects\/\$\{projectId\}\/tasks/);
  assert.doesNotMatch(action, /\/send|invoices|payments/);
});
