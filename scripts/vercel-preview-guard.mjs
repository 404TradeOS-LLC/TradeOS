#!/usr/bin/env node
// Vercel preview guard (wave 2): cancel superseded + draft-PR Preview builds.
//
// Modes:
//   guard   — cancel in-progress Previews classified by
//             vercel-preview-guard-lib.mjs (superseded older SHAs; every
//             in-progress Preview when the PR is a draft). Polls briefly
//             because Vercel may create the head deployment seconds after
//             the GitHub event that triggered this run.
//   undraft — on ready_for_review, redeploy a head-SHA Preview the draft
//             guard canceled, so signed-in proof Previews work undrafted.
//
// Auth: VERCEL_TOKEN env (existing repo secret used by the other Vercel
// workflows). The value is never printed. --dry-run classifies and prints
// the plan without any mutating call.
import {
  classifyCancellations,
  headDeploymentObserved,
  planUndraftRedeploys,
  projectsForBranch,
} from "./vercel-preview-guard-lib.mjs";

const TEAM_ID = "team_nY1VrcaEYEr4rcW7Gxweq7LP";
const API = "https://api.vercel.com";

function parseArgs(argv) {
  const args = { mode: "guard", draft: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--branch") args.branch = argv[++i];
    else if (arg === "--sha") args.sha = argv[++i];
    else if (arg === "--mode") args.mode = argv[++i];
    else if (arg === "--draft") args.draft = argv[++i] === "true";
    else if (arg === "--dry-run") args.dryRun = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!args.branch) throw new Error("--branch is required");
  if (!args.sha) throw new Error("--sha is required");
  if (!["guard", "undraft"].includes(args.mode)) {
    throw new Error(`--mode must be guard|undraft, got ${args.mode}`);
  }
  return args;
}

async function vercel(token, path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function listBranchDeployments(token, branch) {
  const query = new URLSearchParams({
    teamId: TEAM_ID,
    branch,
    limit: "100",
  });
  const { status, body } = await vercel(token, `/v6/deployments?${query}`);
  if (status !== 200) {
    throw new Error(`list deployments failed: HTTP ${status}`);
  }
  return body?.deployments ?? [];
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runGuard(token, args) {
  // Non-allowlisted branches never get a Vercel Preview, so there is no
  // creation lag to wait out — one classification pass is enough.
  const attempts =
    projectsForBranch(args.branch).length === 0
      ? 1
      : Number(process.env.GUARD_ATTEMPTS ?? 6);
  const intervalMs = Number(process.env.GUARD_INTERVAL_MS ?? 20_000);
  const canceled = new Set();
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const deployments = await listBranchDeployments(token, args.branch);
    const plan = classifyCancellations(deployments, {
      branch: args.branch,
      currentSha: args.sha,
      draft: args.draft,
    }).filter((entry) => !canceled.has(entry.id));
    for (const entry of plan) {
      const label = `${entry.project} ${entry.id} sha=${entry.sha.slice(0, 8)} state=${entry.state} reason=${entry.reason}`;
      if (args.dryRun) {
        console.log(`[dry-run] would cancel ${label}`);
        canceled.add(entry.id);
        continue;
      }
      const { status } = await vercel(
        token,
        `/v12/deployments/${entry.id}/cancel?teamId=${TEAM_ID}`,
        { method: "PATCH", body: "{}" },
      );
      if (status === 200) {
        console.log(`canceled ${label}`);
        canceled.add(entry.id);
      } else if (status === 400) {
        // Finished between listing and cancel; READY/ERROR/CANCELED are
        // never forced. This is the expected race, not a failure.
        console.log(`already finished, not canceled: ${label}`);
        canceled.add(entry.id);
      } else {
        throw new Error(`cancel ${entry.id} failed: HTTP ${status}`);
      }
    }
    const observed = headDeploymentObserved(deployments, {
      branch: args.branch,
      currentSha: args.sha,
    });
    // Superseded builds exist before the event, so one pass handles them.
    // Keep polling only while the head deployment has not appeared yet —
    // a draft head build must be caught when Vercel creates it. When the
    // ignore-build step skips the head, nothing appears and we stop after
    // the bounded attempts with nothing to cancel.
    if (observed || attempt === attempts) {
      console.log(
        `guard done: branch=${args.branch} draft=${args.draft} ` +
          `canceled=${canceled.size} headObserved=${observed} attempts=${attempt}`,
      );
      return;
    }
    await sleep(intervalMs);
  }
}

async function runUndraft(token, args) {
  const deployments = await listBranchDeployments(token, args.branch);
  const plans = planUndraftRedeploys(deployments, {
    branch: args.branch,
    currentSha: args.sha,
  });
  if (plans.length === 0) {
    console.log(
      `undraft: no redeploy needed for ${args.branch}@${args.sha.slice(0, 8)} ` +
        "(READY/in-progress Preview exists, or none was canceled)",
    );
    return;
  }
  for (const plan of plans) {
    const label = `${plan.project} redeploy-of=${plan.redeployId} sha=${plan.sha.slice(0, 8)}`;
    if (args.dryRun) {
      console.log(`[dry-run] would redeploy ${label}`);
      continue;
    }
    const { status, body } = await vercel(
      token,
      `/v13/deployments?teamId=${TEAM_ID}&forceNew=1`,
      {
        method: "POST",
        body: JSON.stringify({
          name: plan.project,
          deploymentId: plan.redeployId,
        }),
      },
    );
    if (status !== 200 && status !== 201) {
      throw new Error(`redeploy ${plan.project} failed: HTTP ${status}`);
    }
    console.log(`redeployed ${label} new=${body?.id ?? body?.uid ?? "unknown"}`);
  }
}

const args = parseArgs(process.argv.slice(2));
const token = process.env.VERCEL_TOKEN;
if (!token) {
  console.error("::error::VERCEL_TOKEN secret is missing; preview guard cannot run.");
  process.exit(1);
}
if (args.mode === "undraft") await runUndraft(token, args);
else await runGuard(token, args);
