import assert from "node:assert/strict";
import test from "node:test";
import { canCreateProject, filterProjects, resolveProjectStatusFilter } from "./projects-list.ts";

const projects = [
  { name: "Demo — Mulberry Condo", siteAddress: "100 Demo St", jobType: "Remodel", status: "active" as const },
  { name: "Demo — Roof Repair", siteAddress: "200 Example Ave", jobType: "Roofing", status: "lead" as const },
  { name: "Demo — Kitchen", siteAddress: null, jobType: null, status: "active" as const },
];

test("search matches name, address, and job type case-insensitively", () => {
  assert.equal(filterProjects(projects, "mulberry", null).length, 1);
  assert.equal(filterProjects(projects, "EXAMPLE AVE", null).length, 1);
  assert.equal(filterProjects(projects, "roofing", null).length, 1);
  assert.equal(filterProjects(projects, "  ", null).length, 3);
  assert.equal(filterProjects(projects, "nope", null).length, 0);
});

test("status filter combines with search", () => {
  assert.equal(filterProjects(projects, "", "active").length, 2);
  assert.equal(filterProjects(projects, "demo", "lead").length, 1);
  assert.equal(filterProjects(projects, "kitchen", "lead").length, 0);
});

test("unknown status filter values are ignored, not trusted", () => {
  assert.equal(resolveProjectStatusFilter("active"), "active");
  assert.equal(resolveProjectStatusFilter("bogus"), null);
  assert.equal(resolveProjectStatusFilter(undefined), null);
});

test("Add project gate mirrors backend crm.write", () => {
  assert.equal(canCreateProject("owner"), true);
  assert.equal(canCreateProject("dispatcher"), true);
  assert.equal(canCreateProject("technician"), false);
  assert.equal(canCreateProject("viewer"), false);
  assert.equal(canCreateProject(null), false);
  assert.equal(canCreateProject(undefined), false);
});
