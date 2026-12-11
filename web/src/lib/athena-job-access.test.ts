import assert from "node:assert/strict";
import test from "node:test";

import {
  canReviewAthenaApprovals,
  canUseJobAthena,
  jobAthenaNotVisibleRedirect,
} from "./athena-job-access.ts";

test("canUseJobAthena grants owner, admin, and dispatcher for any job", () => {
  for (const role of ["owner", "admin", "dispatcher"]) {
    assert.deepEqual(canUseJobAthena(role, "user-1", []), { granted: true, reason: "granted" });
    assert.deepEqual(canUseJobAthena(role, undefined, ["user-9"]), { granted: true, reason: "granted" });
  }
});

test("canUseJobAthena grants a technician only when assigned to the job", () => {
  assert.deepEqual(canUseJobAthena("technician", "tech-1", ["tech-1", "tech-2"]), {
    granted: true,
    reason: "granted",
  });
  assert.deepEqual(canUseJobAthena("technician", "tech-1", ["tech-2"]), {
    granted: false,
    reason: "technician_not_assigned",
  });
  assert.deepEqual(canUseJobAthena("technician", "tech-1", []), {
    granted: false,
    reason: "technician_not_assigned",
  });
});

test("canUseJobAthena denies a technician with no resolvable user id", () => {
  assert.deepEqual(canUseJobAthena("technician", undefined, ["tech-1"]), {
    granted: false,
    reason: "technician_not_assigned",
  });
  assert.deepEqual(canUseJobAthena("technician", null, ["tech-1"]), {
    granted: false,
    reason: "technician_not_assigned",
  });
  assert.deepEqual(canUseJobAthena("technician", "", ["tech-1"]), {
    granted: false,
    reason: "technician_not_assigned",
  });
});

test("canUseJobAthena denies viewer and unknown roles", () => {
  for (const role of ["viewer", "auditor", "", undefined, null]) {
    assert.deepEqual(canUseJobAthena(role, "user-1", ["user-1"]), {
      granted: false,
      reason: "role_not_permitted",
    });
  }
});

test("canReviewAthenaApprovals is owner/admin only", () => {
  assert.equal(canReviewAthenaApprovals("owner"), true);
  assert.equal(canReviewAthenaApprovals("admin"), true);
  for (const role of ["dispatcher", "technician", "viewer", "", undefined, null]) {
    assert.equal(canReviewAthenaApprovals(role), false);
  }
});

test("jobAthenaNotVisibleRedirect sends an unassigned technician to /field (DES-4 D2)", () => {
  // The scoped job API 404s for a job outside the technician's access, so
  // the route must redirect instead of throwing to the error boundary.
  assert.equal(
    jobAthenaNotVisibleRedirect("technician", "proj-1", "job-1"),
    "/field?job=job-1"
  );
  assert.equal(
    jobAthenaNotVisibleRedirect("technician", "proj-1", "job/with space"),
    "/field?job=job%2Fwith%20space"
  );
});

test("jobAthenaNotVisibleRedirect preserves other denied roles' job-page path", () => {
  for (const role of ["viewer", "auditor", "", undefined, null]) {
    assert.equal(
      jobAthenaNotVisibleRedirect(role, "proj-1", "job-1"),
      "/projects/proj-1/jobs/job-1"
    );
  }
});

test("jobAthenaNotVisibleRedirect leaves manager roles to notFound", () => {
  // Owner/admin/dispatcher are granted for any org job, so a job invisible
  // to them is genuinely not found — no redirect.
  for (const role of ["owner", "admin", "dispatcher"]) {
    assert.equal(jobAthenaNotVisibleRedirect(role, "proj-1", "job-1"), null);
  }
});
