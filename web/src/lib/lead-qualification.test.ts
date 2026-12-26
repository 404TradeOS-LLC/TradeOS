import assert from "node:assert/strict";
import test from "node:test";
import { buildLeadQualificationModel, formatLeadBudget } from "./lead-qualification.ts";
import type { Customer, Project, SiteVisit } from "./api.ts";

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: "project-1",
    orgId: "org-1",
    customerId: "customer-1",
    name: "Kitchen remodel",
    jobType: "Remodel",
    siteAddress: "123 Main St",
    simpleScope: "Replace cabinets and counters.",
    regionId: null,
    status: "lead",
    budgetAmount: null,
    timeline: null,
    source: null,
    qualifiedAt: null,
    createdAt: "2026-12-20T12:00:00.000Z",
    ...overrides,
  };
}

const customer = {
  id: "customer-1",
  name: "Jamie Example",
  email: "jamie@example.com",
  phone: "812-555-0101",
} as Customer;

function capturedVisit(overrides: Partial<SiteVisit> = {}): SiteVisit {
  return {
    id: "visit-1",
    jobId: null,
    scheduledAt: null,
    capturedAt: "2026-12-21T15:00:00.000Z",
    transcript: null,
    notes: "Cabinets are stock sizes.",
    detailsJson: null,
    measurementsJson: { squareFeet: 180 },
    aiQuestionsJson: ["Keep the existing sink location?"],
    missingInfoJson: ["Confirm countertop material."],
    confidenceScore: 82,
    createdAt: "2026-12-21T15:00:00.000Z",
    ...overrides,
  };
}

test("unqualified lead reports missing opportunity fields and deterministic suggestions", () => {
  const model = buildLeadQualificationModel({
    project: project(),
    customer,
    siteVisits: [],
    projectFiles: [],
    estimateCount: 0,
  });
  assert.equal(model.qualified, false);
  assert.equal(model.readyToEstimate, false);
  assert.deepEqual(model.missingOpportunityFields, ["budget", "timeline", "source"]);
  assert.ok(model.suggestions.some((s) => s.id === "opportunity"));
  assert.ok(model.suggestions.some((s) => s.id === "schedule-visit"));
  assert.equal(model.handoffChecklist.find((i) => i.id === "qualified")?.done, false);
});

test("qualified lead with captured visit is ready and carries facts", () => {
  const model = buildLeadQualificationModel({
    project: project({
      budgetAmount: 25000,
      timeline: "Spring 2027",
      source: "Referral",
      qualifiedAt: "2026-12-22T12:00:00.000Z",
      status: "estimating",
    }),
    customer,
    siteVisits: [capturedVisit()],
    projectFiles: [{ id: "f1", fileType: "photo", fileUrl: "x", fileName: "a.jpg", storagePath: null, createdAt: "2026-12-21T15:00:00.000Z" }],
    estimateCount: 0,
  });
  assert.equal(model.qualified, true);
  assert.equal(model.readyToEstimate, true);
  assert.deepEqual(model.missingOpportunityFields, []);
  assert.ok(model.suggestions.some((s) => s.id === "create-estimate"));
  assert.ok(model.extractedFacts.some((f) => f.label === "Budget" && f.value === "$25,000"));
  assert.ok(model.extractedFacts.some((f) => f.label === "Square Feet" && f.value === "180"));
  assert.equal(model.handoffChecklist.find((i) => i.id === "opportunity")?.done, true);
  assert.equal(model.handoffChecklist.find((i) => i.id === "missing-info")?.done, false);
});

test("overdue scheduled visit is flagged, never presented as an active session", () => {
  const model = buildLeadQualificationModel({
    project: project({ qualifiedAt: "2026-12-22T12:00:00.000Z" }),
    customer,
    siteVisits: [capturedVisit({ id: "visit-2", capturedAt: null, scheduledAt: "2026-12-25T15:00:00.000Z", measurementsJson: null, aiQuestionsJson: null, missingInfoJson: null, confidenceScore: null, notes: null })],
    projectFiles: [],
    estimateCount: 0,
    now: new Date("2026-12-26T12:00:00.000Z"),
  });
  assert.equal(model.visitOverdue, true);
  assert.ok(model.suggestions.some((s) => s.id === "capture-visit"));
});

test("formatLeadBudget handles null and cents", () => {
  assert.equal(formatLeadBudget(null), null);
  assert.equal(formatLeadBudget(undefined), null);
  assert.equal(formatLeadBudget(12500), "$12,500");
  assert.equal(formatLeadBudget(12500.5), "$12,500.50");
});
