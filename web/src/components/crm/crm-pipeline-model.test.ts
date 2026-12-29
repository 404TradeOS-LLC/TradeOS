import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPipelineLanes,
  pipelineStageFor,
  PIPELINE_PROJECT_STATUSES,
  PIPELINE_STAGES,
} from "./crm-pipeline-model.ts";

const project = (id: string, status: string, qualifiedAt: string | null = null) => ({ id, status, qualifiedAt });
const proposal = (projectId: string, status: string, updatedAt = "2026-12-01T00:00:00Z") => ({
  projectId,
  status,
  updatedAt,
});

test("every canonical project status maps deterministically with no proposal or site visit", () => {
  const expected: Record<string, string | null> = {
    lead: "lead",
    estimating: "estimating",
    awarded: "awarded",
    active: null,
    on_hold: null,
    completed: null,
    archived: null,
  };
  for (const [status, stage] of Object.entries(expected)) {
    assert.equal(
      pipelineStageFor({ projectStatus: status, proposalStatus: null, hasSiteVisit: false }),
      stage,
      status
    );
  }
});

test("post-pipeline projects never leak into Proposal Sent via a stale sent proposal (#1397)", () => {
  for (const status of ["active", "on_hold", "completed", "archived"]) {
    for (const proposalStatus of ["sent", "viewed"]) {
      assert.equal(
        pipelineStageFor({ projectStatus: status, proposalStatus, hasSiteVisit: true }),
        null,
        `${status} + ${proposalStatus}`
      );
    }
  }
});

test("pre-job milestones refine the lane", () => {
  // Site visit captured, nothing proposed yet.
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: null, hasSiteVisit: true }), "ready");
  assert.equal(pipelineStageFor({ projectStatus: "estimating", proposalStatus: null, hasSiteVisit: true }), "ready");
  // Sent/viewed proposal wins over the site-visit milestone.
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: "sent", hasSiteVisit: true }), "proposal");
  assert.equal(pipelineStageFor({ projectStatus: "estimating", proposalStatus: "viewed", hasSiteVisit: false }), "proposal");
  // A draft/accepted/declined proposal does not move the lane by itself;
  // the project status remains the oracle, matching the projects list.
  assert.equal(pipelineStageFor({ projectStatus: "estimating", proposalStatus: "draft", hasSiteVisit: true }), "estimating");
  assert.equal(pipelineStageFor({ projectStatus: "estimating", proposalStatus: "accepted", hasSiteVisit: false }), "estimating");
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: "declined", hasSiteVisit: true }), "lead");
  // Awarded wins even if a newer sent proposal exists (change-order quote).
  assert.equal(pipelineStageFor({ projectStatus: "awarded", proposalStatus: "sent", hasSiteVisit: true }), "awarded");
});

test("lane counts reconcile with project-list statuses for a full lifecycle fixture", () => {
  // Mirrors the Dec 11 demo set plus pre-existing real work and edge statuses.
  const projects = [
    project("thompson-paint", "lead"), // lead + site visit task only
    project("mitchell-kitchen", "estimating"), // draft estimate, no proposal
    project("carter-bathroom", "estimating"), // proposal sent
    project("gonzalez-deck", "awarded"), // accepted, scheduled
    project("chen-basement", "active"), // in progress, accepted proposal
    project("mitchell-pantry", "awarded"), // invoiced, partial payment
    project("gonzalez-porch", "awarded"), // paid in full
    project("real-lead", "lead"),
    project("real-estimating", "estimating"), // site visit captured
    project("real-completed", "completed"), // stale sent proposal on file
    project("real-archived", "archived"), // lost, proposal was sent
    project("real-on-hold", "on_hold"),
  ];
  const proposals = [
    proposal("carter-bathroom", "sent"),
    proposal("gonzalez-deck", "accepted"),
    proposal("chen-basement", "accepted"),
    proposal("mitchell-pantry", "accepted"),
    proposal("gonzalez-porch", "accepted"),
    proposal("real-completed", "sent"),
    proposal("real-archived", "viewed"),
  ];
  const siteVisits = new Set(["thompson-paint", "real-estimating"]);

  const lanes = buildPipelineLanes(projects, proposals, siteVisits);
  const counts = Object.fromEntries(PIPELINE_STAGES.map((stage) => [stage.id, lanes.get(stage.id)?.length]));

  assert.deepEqual(counts, { lead: 1, qualified: 0, ready: 2, estimating: 1, proposal: 1, awarded: 3 });

  // Reconciliation invariant: lanes partition exactly the pre-job projects.
  const laneTotal = [...lanes.values()].reduce((sum, lane) => sum + lane.length, 0);
  const preJobTotal = projects.filter((p) =>
    (PIPELINE_PROJECT_STATUSES as readonly string[]).includes(p.status)
  ).length;
  assert.equal(laneTotal, preJobTotal);
  const lanedIds = [...lanes.values()].flat().map((p) => p.id);
  assert.equal(new Set(lanedIds).size, lanedIds.length, "no project in two lanes");
});

test("the newest proposal decides the lane when a project has several", () => {
  const projects = [project("p1", "estimating"), project("p2", "estimating")];
  const proposals = [
    proposal("p1", "sent", "2026-11-01T00:00:00Z"),
    proposal("p1", "accepted", "2026-12-01T00:00:00Z"), // newest: accepted
    proposal("p2", "declined", "2026-11-01T00:00:00Z"),
    proposal("p2", "sent", "2026-12-01T00:00:00Z"), // newest: sent
  ];
  const lanes = buildPipelineLanes(projects, proposals, new Set());
  assert.deepEqual(lanes.get("estimating")?.map((p) => p.id), ["p1"]);
  assert.deepEqual(lanes.get("proposal")?.map((p) => p.id), ["p2"]);
});

test("qualified leads occupy the Qualified lane until a further milestone", () => {
  const qualifiedAt = "2026-12-26T12:00:00Z";
  // Qualified, no visit yet: Qualified lane.
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: null, hasSiteVisit: false, qualifiedAt }), "qualified");
  // Unqualified lead stays Lead; missing qualifiedAt is not qualified.
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: null, hasSiteVisit: false, qualifiedAt: null }), "lead");
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: null, hasSiteVisit: false }), "lead");
  // Further milestones outrank Qualified.
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: null, hasSiteVisit: true, qualifiedAt }), "ready");
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: "sent", hasSiteVisit: false, qualifiedAt }), "proposal");
  assert.equal(pipelineStageFor({ projectStatus: "awarded", proposalStatus: null, hasSiteVisit: false, qualifiedAt }), "awarded");
  // Estimating outranks Qualified (estimate work already started).
  assert.equal(pipelineStageFor({ projectStatus: "estimating", proposalStatus: null, hasSiteVisit: false, qualifiedAt }), "estimating");
  // A declined proposal falls back to Qualified for rework, not Lead.
  assert.equal(pipelineStageFor({ projectStatus: "lead", proposalStatus: "declined", hasSiteVisit: true, qualifiedAt }), "qualified");
  // Post-pipeline statuses never enter Qualified via a stale stamp.
  for (const status of ["active", "on_hold", "completed", "archived"]) {
    assert.equal(pipelineStageFor({ projectStatus: status, proposalStatus: null, hasSiteVisit: false, qualifiedAt }), null, status);
  }
});

test("lane counts reconcile with qualified leads in the fixture", () => {
  const projects = [
    project("new-lead", "lead"),
    project("qualified-lead", "lead", "2026-12-26T12:00:00Z"),
    project("qualified-visited", "lead", "2026-12-20T12:00:00Z"),
    project("qualified-estimating", "estimating", "2026-12-18T12:00:00Z"),
  ];
  const lanes = buildPipelineLanes(projects, [], new Set(["qualified-visited"]));
  const counts = Object.fromEntries(PIPELINE_STAGES.map((stage) => [stage.id, lanes.get(stage.id)?.length]));
  assert.deepEqual(counts, { lead: 1, qualified: 1, ready: 1, estimating: 1, proposal: 0, awarded: 0 });
  assert.deepEqual(lanes.get("qualified")?.map((p) => p.id), ["qualified-lead"]);
  // Stage order is lifecycle order.
  assert.deepEqual(PIPELINE_STAGES.map((stage) => stage.id), ["lead", "qualified", "ready", "estimating", "proposal", "awarded"]);
});
