// Pure classification for the Vercel preview guard (wave 2, items 1+2).
//
// Item 1: when a PR branch pushes again, cancel still-in-progress Preview
// deployments for older SHAs on the same branch/project (superseded).
// Item 2: draft PRs get no Preview — cancel in-progress Preview deployments
// for a draft PR's branch, including the current head SHA.
//
// Hard safety rails, in order:
// - `main` and `staging` are never touched (production + shared staging).
// - Production-target deployments are never touched.
// - Only BUILDING / QUEUED / INITIALIZING deployments are cancelable;
//   READY / ERROR / CANCELED (finished) deployments are never touched.
// - Only deployments whose git ref is exactly the branch in question.

export const CANCELABLE_STATES = new Set(["BUILDING", "QUEUED", "INITIALIZING"]);
export const PROTECTED_BRANCHES = new Set(["main", "staging"]);

// Projects that auto-deploy Previews per branch pattern, mirroring
// `git.deploymentEnabled` in app/web/forge-agent/forge-worker vercel.json.
// Used only to decide undraft redeploys; cancellation is branch-scoped and
// project-agnostic so a future allowlist change cannot strand a build.
export const PREVIEW_PROJECTS = [
  {
    pattern: /^feat\/costbook-/,
    projects: ["tradeos-costbook", "tradeos-costbook-web"],
  },
  {
    pattern: /^feat\/forge-/,
    projects: ["tradeos-forge-agent", "tradeos-forge-worker"],
  },
];

export function projectsForBranch(branch) {
  for (const entry of PREVIEW_PROJECTS) {
    if (entry.pattern.test(branch)) return [...entry.projects];
  }
  return [];
}

function deploymentId(deployment) {
  return deployment.uid ?? deployment.id ?? null;
}

function deploymentSha(deployment) {
  return deployment.meta?.githubCommitSha ?? null;
}

function deploymentRef(deployment) {
  return deployment.meta?.githubCommitRef ?? null;
}

function isGuardablePreview(deployment, branch) {
  if (PROTECTED_BRANCHES.has(branch)) return false;
  if (deployment.target === "production") return false;
  if (deploymentRef(deployment) !== branch) return false;
  return true;
}

/**
 * Decide which deployments to cancel for `branch` at `currentSha`.
 * `draft` true cancels every in-progress Preview on the branch (item 2);
 * otherwise only older-SHA in-progress Previews are superseded (item 1).
 */
export function classifyCancellations(deployments, { branch, currentSha, draft }) {
  if (!branch || PROTECTED_BRANCHES.has(branch)) return [];
  const cancellations = [];
  for (const deployment of deployments) {
    if (!isGuardablePreview(deployment, branch)) continue;
    if (!CANCELABLE_STATES.has(deployment.state)) continue;
    const sha = deploymentSha(deployment);
    if (!sha) continue;
    let reason = null;
    if (draft) reason = "draft-pr";
    else if (currentSha && sha !== currentSha) reason = "superseded";
    if (!reason) continue;
    cancellations.push({
      id: deploymentId(deployment),
      project: deployment.name ?? null,
      sha,
      state: deployment.state,
      reason,
    });
  }
  return cancellations.filter((entry) => entry.id);
}

/**
 * On undraft (ready_for_review), a signed-in proof Preview must exist for the
 * head SHA. If the draft guard canceled it, plan a redeploy of the canceled
 * deployment — but only for allowlisted projects with no READY or
 * in-progress Preview already serving/building the head SHA.
 */
export function planUndraftRedeploys(deployments, { branch, currentSha }) {
  if (!branch || !currentSha || PROTECTED_BRANCHES.has(branch)) return [];
  const plans = [];
  for (const project of projectsForBranch(branch)) {
    const forProject = deployments.filter(
      (deployment) =>
        deployment.name === project &&
        isGuardablePreview(deployment, branch) &&
        deploymentSha(deployment) === currentSha,
    );
    const servingOrBuilding = forProject.some(
      (deployment) =>
        deployment.state === "READY" || CANCELABLE_STATES.has(deployment.state),
    );
    if (servingOrBuilding) continue;
    const canceled = forProject
      .filter((deployment) => deployment.state === "CANCELED")
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    if (canceled.length === 0) continue;
    plans.push({ project, redeployId: deploymentId(canceled[0]), sha: currentSha });
  }
  return plans.filter((plan) => plan.redeployId);
}

/** True once Vercel has created any deployment for the branch+head SHA. */
export function headDeploymentObserved(deployments, { branch, currentSha }) {
  return deployments.some(
    (deployment) =>
      isGuardablePreview(deployment, branch) &&
      deploymentSha(deployment) === currentSha,
  );
}
