import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Project detail only uses the canonical Lead overview for supported pre-estimate states", async () => {
  const page = await readSource("../../app/(app)/projects/[id]/page.tsx");

  assert.match(page, /const showCanonicalLeadOverview =/);
  assert.match(page, /activeTab === "overview"/);
  assert.match(page, /project\.estimates\.length === 0/);
  assert.match(page, /project\.proposals\.length === 0/);
  assert.match(page, /project\.contracts\.length === 0/);
  assert.match(page, /project\.jobs\.length === 0/);
  assert.match(page, /project\.status === "lead"/);
  assert.match(page, /project\.status === "estimating" && latestCapturedSiteVisit\(project\.siteVisits\)/);
  assert.match(page, /<LeadOverview/);
});

test("Lead overview stays Project-backed with qualification stamped on the Project", async () => {
  const source = await readSource("./lead-overview.tsx");

  assert.match(source, /Project-backed lead/);
  assert.match(source, /qualifiedAt/);
  assert.match(source, /Qualify Lead/);
  assert.match(source, /qualifyLeadAction/);
  assert.match(source, /updateLeadOpportunityAction/);
  assert.match(source, /Lead progress/);
  assert.match(source, /label="Inquiry"/);
  assert.match(source, /label="Qualified"/);
  assert.match(source, /label="Site Visit"/);
  assert.match(source, /label="Estimate"/);
  assert.match(source, /label="Won"/);
  assert.doesNotMatch(source, /leadId|opportunityId|crmStage/);
});

test("Lead overview opportunity card, Athena rail, and handoff checklist are deterministic", async () => {
  const source = await readSource("./lead-overview.tsx");

  // Editable/displayed opportunity facts.
  assert.match(source, /name="budgetAmount"/);
  assert.match(source, /name="timeline"/);
  assert.match(source, /name="source"/);
  assert.match(source, /Save opportunity/);
  // Message / Respond actions from saved contact facts.
  assert.match(source, /sms:/);
  assert.match(source, />\s*Message/);
  assert.match(source, />\s*Respond/);
  // Athena rail: deterministic suggestions + recorded facts, no fake AI.
  assert.match(source, /Athena/);
  assert.match(source, /Deterministic checks from saved lead facts — no model call, nothing invented/);
  assert.match(source, /Recorded facts/);
  assert.match(source, /buildLeadQualificationModel/);
  // Estimate handoff checklist + carry-over copy.
  assert.match(source, /Estimate handoff checklist/);
  assert.match(source, /carry into estimate creation/);
  assert.doesNotMatch(source, /VISIT ACTIVE|active visit session/i);
});

test("Ready-to-estimate state uses the real Site Visit evidence and existing Estimate action", async () => {
  const source = await readSource("./lead-overview.tsx");

  assert.match(source, /const readyToEstimate = model\.readyToEstimate/);
  assert.match(source, /Ready to Estimate/);
  assert.match(source, /createEstimateAction/);
  assert.match(source, /Create Estimate/);
  assert.match(source, /Site Visit findings remain attached here for estimator review/);
  assert.match(source, /does not claim they are automatically converted into priced line items/);
});

test("Site Visit form is capture-first with advanced details progressively disclosed", async () => {
  const source = await readSource("./site-visit-form.tsx");

  assert.match(source, /Site Visit Capture/);
  assert.match(source, /Quick capture/);
  assert.match(source, /name="photos"/);
  assert.match(source, /capture="environment"/);
  assert.match(source, /name="squareFeet"/);
  assert.match(source, /name="linearFeet"/);
  assert.match(source, /name="fixtureCount"/);
  assert.match(source, /name="notes"/);
  assert.match(source, /<details className=/);
  assert.match(source, /More visit details/);
  assert.match(source, /name="gps"/);
  assert.match(source, /name="transcript"/);
  assert.match(source, /name="customerNotes"/);
  assert.match(source, /Finish Visit/);
});

test("scheduled Job context stays attached through Site Visit capture without replacing project-only intake", async () => {
  const intake = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");
  const form = await readSource("./site-visit-form.tsx");
  const workspace = await readSource("./project-workspace.tsx");

  assert.match(intake, /resolveSiteVisitJob\(project\.jobs, query\.job\)/);
  assert.match(intake, /latestCapturedSiteVisit\(project\.siteVisits, linkedJob\.id\)/);
  assert.match(intake, /Scheduled Job context is unavailable for this Project\. This Site Visit will remain Project-only\./);
  assert.match(intake, /<ScheduleSiteVisitCard/);
  assert.match(intake, /<RescheduleSiteVisitForm/);
  assert.match(intake, /<SiteVisitForm projectId=\{project\.id\} jobId=\{linkedJob\?\.id \?\? null\} timeZone=\{timeZone\} scheduledVisit=\{scheduledVisit\} \/>/);
  assert.match(form, /jobId \? <input type="hidden" name="jobId" value=\{jobId\} \/> : null/);
  assert.match(workspace, /buildSiteVisitCaptureHref\(project\.id, job\.id\)/);
  assert.match(workspace, /Capture site visit/);
});

test("Site Visit intake hands off to Estimate instead of skipping to Proposal", async () => {
  const source = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");

  assert.match(source, /Estimate handoff/);
  assert.match(source, /createEstimateAction/);
  assert.match(source, /Create Estimate/);
  assert.match(source, /Open Estimate/);
  assert.match(source, /const latestProjectVisit = latestCapturedSiteVisit\(project\.siteVisits\)/);
  assert.match(source, /\{latestEstimate \? \(/);
  assert.match(source, /: !latestProjectVisit \? \(/);
  assert.match(source, /are not silently converted into priced line items/);
  assert.match(source, /Estimate handoff checklist/);
  assert.match(source, /buildLeadQualificationModel/);
  assert.doesNotMatch(source, /Continue to proposal draft|\/proposals\/new/);
});

test("Site Visit intake renders current missing-information analysis without fabricating active-session state", async () => {
  const source = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");

  assert.match(source, /What still needs captured\?/);
  assert.match(source, /missingInfo\.slice\(0, 4\)/);
  assert.match(source, /aiQuestions\.slice\(0, 3\)/);
  assert.match(source, /Saving another Site Visit refreshes it/);
  assert.doesNotMatch(source, /VISIT ACTIVE|active visit session/i);
});

test("intake confidence is treated as the stored 0-100 score", async () => {
  const lead = await readSource("./lead-overview.tsx");
  const intake = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");

  assert.match(lead, /Math\.round\(latestVisit\.confidenceScore\)/);
  assert.doesNotMatch(lead, /confidenceScore \* 100/);
  assert.match(intake, /AIProgressIndicator label="Intake readiness" value=\{latestVisit\?\.confidenceScore \?\? 0\}/);
});
