import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyCancellations,
  headDeploymentObserved,
  planUndraftRedeploys,
  projectsForBranch,
} from "../vercel-preview-guard-lib.mjs";

const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OLD = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const BRANCH = "feat/costbook-widget";

function deployment(overrides = {}) {
  return {
    uid: "dpl_test",
    name: "tradeos-costbook-web",
    state: "BUILDING",
    target: null,
    created: 1,
    meta: { githubCommitRef: BRANCH, githubCommitSha: OLD },
    ...overrides,
  };
}

test("superseded: older-SHA in-progress previews cancel, head build kept", () => {
  const plan = classifyCancellations(
    [
      deployment({ uid: "dpl_old_building" }),
      deployment({
        uid: "dpl_old_queued",
        name: "tradeos-costbook",
        state: "QUEUED",
      }),
      deployment({
        uid: "dpl_head",
        meta: { githubCommitRef: BRANCH, githubCommitSha: HEAD },
      }),
    ],
    { branch: BRANCH, currentSha: HEAD, draft: false },
  );
  assert.deepEqual(
    plan.map((entry) => [entry.id, entry.reason]),
    [
      ["dpl_old_building", "superseded"],
      ["dpl_old_queued", "superseded"],
    ],
  );
});

test("draft: every in-progress preview cancels, including head SHA", () => {
  const plan = classifyCancellations(
    [
      deployment({ uid: "dpl_old" }),
      deployment({
        uid: "dpl_head",
        state: "INITIALIZING",
        meta: { githubCommitRef: BRANCH, githubCommitSha: HEAD },
      }),
    ],
    { branch: BRANCH, currentSha: HEAD, draft: true },
  );
  assert.deepEqual(
    plan.map((entry) => [entry.id, entry.reason]),
    [
      ["dpl_old", "draft-pr"],
      ["dpl_head", "draft-pr"],
    ],
  );
});

test("never cancels READY, ERROR, or CANCELED deployments", () => {
  for (const state of ["READY", "ERROR", "CANCELED"]) {
    const plan = classifyCancellations([deployment({ state })], {
      branch: BRANCH,
      currentSha: HEAD,
      draft: true,
    });
    assert.deepEqual(plan, [], state);
  }
});

test("never cancels main, staging, or production-target deployments", () => {
  const staging = deployment({
    meta: { githubCommitRef: "staging", githubCommitSha: OLD },
  });
  assert.deepEqual(
    classifyCancellations([staging], {
      branch: "staging",
      currentSha: HEAD,
      draft: true,
    }),
    [],
  );
  const main = deployment({
    target: "production",
    meta: { githubCommitRef: "main", githubCommitSha: OLD },
  });
  assert.deepEqual(
    classifyCancellations([main], {
      branch: "main",
      currentSha: HEAD,
      draft: true,
    }),
    [],
  );
  // Even if a production deployment somehow carried the PR branch ref.
  const productionOnBranch = deployment({ target: "production" });
  assert.deepEqual(
    classifyCancellations([productionOnBranch], {
      branch: BRANCH,
      currentSha: HEAD,
      draft: true,
    }),
    [],
  );
});

test("other branches and missing SHAs are untouched", () => {
  const plan = classifyCancellations(
    [
      deployment({
        uid: "dpl_other",
        meta: { githubCommitRef: "feat/costbook-other", githubCommitSha: OLD },
      }),
      deployment({ uid: "dpl_nosha", meta: { githubCommitRef: BRANCH } }),
    ],
    { branch: BRANCH, currentSha: HEAD, draft: true },
  );
  assert.deepEqual(plan, []);
});

test("undraft redeploys only canceled head previews with nothing serving", () => {
  const canceledWeb = deployment({
    uid: "dpl_web_canceled",
    state: "CANCELED",
    created: 2,
    meta: { githubCommitRef: BRANCH, githubCommitSha: HEAD },
  });
  const readyBackend = deployment({
    uid: "dpl_backend_ready",
    name: "tradeos-costbook",
    state: "READY",
    meta: { githubCommitRef: BRANCH, githubCommitSha: HEAD },
  });
  assert.deepEqual(
    planUndraftRedeploys([canceledWeb, readyBackend], {
      branch: BRANCH,
      currentSha: HEAD,
    }),
    [{ project: "tradeos-costbook-web", redeployId: "dpl_web_canceled", sha: HEAD }],
  );
});

test("undraft does nothing when a head preview is building or none was canceled", () => {
  const building = deployment({
    state: "BUILDING",
    meta: { githubCommitRef: BRANCH, githubCommitSha: HEAD },
  });
  assert.deepEqual(
    planUndraftRedeploys([building], { branch: BRANCH, currentSha: HEAD }),
    [],
  );
  assert.deepEqual(
    planUndraftRedeploys([], { branch: BRANCH, currentSha: HEAD }),
    [],
  );
  // Non-allowlisted branches never get a redeploy (Vercel would not have
  // built a Preview for them in the first place).
  assert.deepEqual(projectsForBranch("fix/anything"), []);
  assert.deepEqual(projectsForBranch("feat/forge-x"), [
    "tradeos-forge-agent",
    "tradeos-forge-worker",
  ]);
});

test("headDeploymentObserved tracks Vercel creation lag", () => {
  assert.equal(
    headDeploymentObserved([deployment()], { branch: BRANCH, currentSha: HEAD }),
    false,
  );
  assert.equal(
    headDeploymentObserved(
      [
        deployment({
          meta: { githubCommitRef: BRANCH, githubCommitSha: HEAD },
        }),
      ],
      { branch: BRANCH, currentSha: HEAD },
    ),
    true,
  );
});
