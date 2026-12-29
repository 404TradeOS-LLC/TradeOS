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

test("Site Visit capture is simplified to photos plus exactly two note boxes", async () => {
  const source = await readSource("./site-visit-form.tsx");

  assert.match(source, /Start capture|Capture/);
  assert.match(source, /name="photos"/);
  assert.match(source, /capture="environment"/);
  assert.match(source, /Scope notes/);
  assert.match(source, /name="notes"/);
  assert.match(source, /Punch \/ materials/);
  assert.match(source, /name="punchMaterials"/);
  assert.match(source, /Finish Visit/);
  // Cut from the form (stored data stays readable on the visit record):
  // GPS, arrival/departure, measurements, transcript, customer/safety boxes.
  assert.doesNotMatch(source, /name="gps"|name="arrivalAt"|name="departureAt"/);
  assert.doesNotMatch(source, /name="squareFeet"|name="linearFeet"|name="fixtureCount"/);
  assert.doesNotMatch(source, /name="transcript"|name="customerNotes"|name="safetyNotes"|name="materialsNeeded"/);
  assert.doesNotMatch(source, /More visit details/);
  // Photo-failure retry reuses the saved visit, never duplicates it.
  assert.match(source, /name="captureRequestKey"/);
  assert.match(source, /savedSiteVisitId/);
  // Per-photo transport: visit saves first, photos downscale and upload
  // one bounded request at a time; the impossible 4x6MB promise is gone.
  assert.match(source, /saveSiteVisitAction/);
  assert.match(source, /prepareSiteVisitPhoto/);
  assert.match(source, /uploadSiteVisitPhotoAction/);
  assert.match(source, /resized on your phone/);
  assert.doesNotMatch(source, /6MB each/);
  // Editing the latest visit prefills scope + punch/materials in place.
  assert.match(source, /editingVisit/);
  assert.match(source, /Edit last visit/);
});

test("Site Visit capture resets after a fully successful save and locks the picker while pending", async () => {
  const source = await readSource("./site-visit-form.tsx");

  // #1694 P2 (1): success navigates to the intake page already on screen,
  // so the mounted form must reset itself — fresh request key, no saved
  // target, photos/results cleared with preview URLs revoked, note boxes
  // emptied — or the next Finish Visit PATCHes the previous visit and
  // re-uploads its photos.
  assert.match(source, /function resetCompletedCapture\(completedVisitId: string\)/);
  assert.match(source, /URL\.revokeObjectURL\(entry\.previewUrl\)/);
  assert.match(source, /setSelectedPhotos\(\[\]\)/);
  assert.match(source, /setPhotoResults\(\[\]\)/);
  assert.match(source, /setSavedSiteVisitId\(null\)/);
  assert.match(source, /setCaptureRequestKey\(newCaptureRequestKey\(\)\)/);
  assert.match(source, /for \(const name of \["notes", "punchMaterials"\]\)/);
  // The completed scheduled visit is not re-targeted from stale props
  // before the refresh lands; explicit edit still targets it.
  assert.match(source, /scheduledVisit\.id !== completedSiteVisitId/);
  assert.match(source, /editingVisit\?\.id \?\?/);
  // Reset runs only on full success: after the partial-failure return,
  // before navigating back to intake.
  const partialFailureReturn = source.indexOf("Tap ${editingVisit");
  const resetCall = source.indexOf("resetCompletedCapture(targetVisitId);");
  const navigate = source.indexOf("router.push(jobId ?");
  assert.ok(partialFailureReturn > -1 && resetCall > partialFailureReturn);
  assert.ok(navigate > resetCall);

  // #1694 P2 (2): the picker is disabled while a save/upload batch is
  // pending, like the Remove buttons — photos picked mid-batch would be
  // silently dropped by the partial-failure handler.
  const picker = source.slice(source.indexOf('id="photos"'), source.indexOf("onChange={(event) => {"));
  assert.match(picker, /disabled=\{isPending\}/);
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
  assert.match(intake, /scheduledVisit=\{scheduledVisit\}/);
  assert.match(intake, /editingVisit=\{editingVisit\}/);
  // Capture/schedule forms are gated by the backend crm.write boundary.
  assert.match(intake, /canCaptureSiteVisit\(settings\.currentRole\)/);
  assert.match(intake, /canCapture \? \(/);
  // Workspace tab is a read-only list linking to intake — no duplicate
  // schedule/reschedule forms there.
  assert.doesNotMatch(workspace, /ScheduleSiteVisitCard|RescheduleSiteVisitForm/);
  assert.match(workspace, /Capture or reschedule on Site Visit/);
  assert.match(form, /jobId \? <input type="hidden" name="jobId" value=\{jobId\} \/> : null/);
  assert.match(workspace, /buildSiteVisitCaptureHref\(project\.id, job\.id\)/);
  assert.match(workspace, /Capture site visit/);
});

test("Site Visit intake hands off to Estimate instead of skipping to Proposal", async () => {
  const source = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");

  assert.match(source, /Build estimate/);
  assert.match(source, /createEstimateAction/);
  assert.match(source, /Open Estimate/);
  assert.match(source, /const latestProjectVisit = latestCapturedSiteVisit\(project\.siteVisits\)/);
  assert.match(source, /\{latestEstimate \? \(/);
  assert.match(source, /: !latestProjectVisit \? \(/);
  assert.match(source, /are not silently converted into priced line items/);
  // #1631 handoff checklist integrated into the Build estimate card.
  assert.match(source, /Estimate handoff checklist/);
  assert.match(source, /buildLeadQualificationModel/);
  assert.doesNotMatch(source, /Continue to proposal draft|\/proposals\/new/);
  // Simplified page: no summary tiles, measurements/summary cards, or the
  // dark Athena material panel mount.
  assert.doesNotMatch(source, /MaterialIntakePanel|MeasurementsCard|SiteVisitSummaryCard|AIProgressIndicator/);
  assert.match(source, /Start capture/);
  assert.match(source, /Last visit/);
  assert.match(source, /Photos from last visit/);
});

test("Site Visit last-visit strip renders still-missing items without fabricating active-session state", async () => {
  const source = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");

  assert.match(source, /Still to capture:/);
  assert.match(source, /missingInfo\.slice\(0, 4\)/);
  assert.match(source, /aiQuestions\.slice\(0, 3\)/);
  assert.doesNotMatch(source, /VISIT ACTIVE|active visit session/i);
});

test("intake confidence is treated as the stored 0-100 score", async () => {
  const lead = await readSource("./lead-overview.tsx");
  const intake = await readSource("../../app/(app)/projects/[id]/intake/page.tsx");

  assert.match(lead, /Math\.round\(latestVisit\.confidenceScore\)/);
  assert.doesNotMatch(lead, /confidenceScore \* 100/);
  assert.match(intake, /intake completeness \{Math\.round\(latestVisit\.confidenceScore\)\}%/);
});
