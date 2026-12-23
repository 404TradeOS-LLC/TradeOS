import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const repositoryRoot = new URL("../../", import.meta.url);
const vercelConfig = JSON.parse(
  readFileSync(new URL("app/vercel.json", repositoryRoot), "utf8"),
);
const webVercelConfig = JSON.parse(
  readFileSync(new URL("web/vercel.json", repositoryRoot), "utf8"),
);
const forgeAgentConfig = JSON.parse(
  readFileSync(new URL("forge-agent/vercel.json", repositoryRoot), "utf8"),
);
const forgeWorkerConfig = JSON.parse(
  readFileSync(new URL("forge-worker/vercel.json", repositoryRoot), "utf8"),
);

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_EMAIL: "deployment-test@tradeos.local",
      GIT_AUTHOR_NAME: "TradeOS deployment test",
      GIT_COMMITTER_EMAIL: "deployment-test@tradeos.local",
      GIT_COMMITTER_NAME: "TradeOS deployment test",
    },
  }).trim();
}

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "tradeos-vercel-ignore-"));
  git(cwd, "init", "--quiet");
  writeFileSync(join(cwd, "README.md"), "initial\n");
  mkdirSync(join(cwd, "app"));
  writeFileSync(join(cwd, "app", "index.ts"), "export {};\n");
  writeFileSync(
    join(cwd, "app", "vercel-ignore-build.sh"),
    readFileSync(new URL("app/vercel-ignore-build.sh", repositoryRoot), "utf8"),
  );
  for (const dir of ["forge-agent", "forge-worker"]) {
    mkdirSync(join(cwd, dir));
    writeFileSync(
      join(cwd, dir, "vercel-ignore-build.sh"),
      readFileSync(new URL(`${dir}/vercel-ignore-build.sh`, repositoryRoot), "utf8"),
    );
  }
  mkdirSync(join(cwd, "web"));
  writeFileSync(
    join(cwd, "web", "vercel-ignore-build.sh"),
    readFileSync(new URL("web/vercel-ignore-build.sh", repositoryRoot), "utf8"),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "initial");
  const previousSha = git(cwd, "rev-parse", "HEAD");

  writeFileSync(join(cwd, "README.md"), "docs-only change\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "docs only");

  return { cwd, previousSha, commitSha: git(cwd, "rev-parse", "HEAD") };
}

function runIgnoredBuildStep(fixtureState, overrides = {}, scriptDir = "app") {
  const config =
    scriptDir === "web"
      ? webVercelConfig
      : scriptDir === "forge-agent"
        ? forgeAgentConfig
        : scriptDir === "forge-worker"
          ? forgeWorkerConfig
          : vercelConfig;
  return spawnSync("sh", ["-c", config.ignoreCommand], {
    cwd: join(fixtureState.cwd, scriptDir),
    env: {
      ...process.env,
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "feature/example",
      VERCEL_GIT_PREVIOUS_SHA: fixtureState.previousSha,
      VERCEL_GIT_COMMIT_SHA: fixtureState.commitSha,
      ...overrides,
    },
  }).status;
}

test("backend ignore command satisfies Vercel's schema length limit", () => {
  assert.ok(Buffer.byteLength(vercelConfig.ignoreCommand, "utf8") <= 256);
});

test("backend previews still skip when backend inputs are unchanged", () => {
  const state = fixture();
  assert.equal(runIgnoredBuildStep(state), 0);
});

test("backend production deploys from main are never skipped as unchanged", () => {
  const state = fixture();
  assert.equal(
    runIgnoredBuildStep(state, {
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "main",
    }),
    1,
  );
});

test("backend previews continue when backend inputs changed", () => {
  const state = fixture();
  writeFileSync(join(state.cwd, "app", "index.ts"), "export const changed = true;\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "backend change");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");

  assert.equal(runIgnoredBuildStep(state), 1);
});

test("missing previous deployment commit fails open to a build", () => {
  const state = fixture();
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "missing" }),
    1,
  );
});

test("staging-branch backend builds always proceed even when backend inputs are unchanged", () => {
  const state = fixture();
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_COMMIT_REF: "staging" }),
    1,
  );
});

test("staging-branch frontend builds always proceed even when frontend inputs are unchanged", () => {
  const state = fixture();
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_COMMIT_REF: "staging" }, "web"),
    1,
  );
});

test("non-staging frontend previews still skip when frontend inputs are unchanged", () => {
  const state = fixture();
  assert.equal(runIgnoredBuildStep(state, {}, "web"), 0);
});


test("automatic Vercel deployments are limited to main and staging", () => {
  for (const [name, config] of [
    ["backend", vercelConfig],
    ["frontend", webVercelConfig],
  ]) {
    assert.equal(config.git.deploymentEnabled["**"], false, `${name} disables unspecified branches`);
    assert.equal(config.git.deploymentEnabled.main, true, `${name} keeps production deployments`);
    assert.equal(config.git.deploymentEnabled.staging, true, `${name} keeps the stable QA environment`);
  }
});

test("Costbook feature previews are opted-in for frontend and backend, not arbitrary branches", () => {
  // Vercel uses minimatch; any matching true rule wins over the ** false catch-all.
  assert.equal(webVercelConfig.git.deploymentEnabled["feat/costbook-*"], true);
  assert.equal(vercelConfig.git.deploymentEnabled["feat/costbook-*"], true);
  assert.equal(vercelConfig.git.deploymentEnabled["**"], false);
  assert.equal(webVercelConfig.git.deploymentEnabled["**"], false);
  assert.equal(webVercelConfig.git.deploymentEnabled.main, true);
  assert.equal(webVercelConfig.git.deploymentEnabled.staging, true);
});

test("forge projects limit automatic deployments to main and feat/forge-*", () => {
  for (const [name, config] of [
    ["forge-agent", forgeAgentConfig],
    ["forge-worker", forgeWorkerConfig],
  ]) {
    assert.equal(config.git.deploymentEnabled["**"], false, `${name} disables unspecified branches`);
    assert.equal(config.git.deploymentEnabled.main, true, `${name} keeps production`);
    assert.equal(config.git.deploymentEnabled["feat/forge-*"], true, `${name} opts in forge previews`);
    assert.equal(config.git.deploymentEnabled.staging, undefined, `${name} has no staging deployment`);
    assert.ok(Buffer.byteLength(config.ignoreCommand, "utf8") <= 256);
  }
});

test("forge previews skip when only docs changed", () => {
  const state = fixture();
  assert.equal(runIgnoredBuildStep(state, {}, "forge-agent"), 0);
  assert.equal(runIgnoredBuildStep(state, {}, "forge-worker"), 0);
});

test("forge production from main skips when forge runtime is unchanged", () => {
  // Regression: every main merge used to rebuild both forge projects
  // (16 production deployments each on 2026-12-23, none touching forge
  // paths). VERCEL_GIT_PREVIOUS_SHA is branch-scoped, so on main the diff
  // below compares against the previous Production deployment.
  const state = fixture();
  for (const dir of ["forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(state, { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }, dir),
      0,
      dir,
    );
  }
});

test("forge production from main builds when forge runtime changed", () => {
  const state = fixture();
  mkdirSync(join(state.cwd, "forge-agent", "agent"), { recursive: true });
  writeFileSync(join(state.cwd, "forge-agent", "agent", "agent.ts"), "export {};\n");
  mkdirSync(join(state.cwd, "forge-worker", "api"), { recursive: true });
  writeFileSync(join(state.cwd, "forge-worker", "api", "health.js"), "export {};\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "forge runtime");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  for (const dir of ["forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(state, { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }, dir),
      1,
      dir,
    );
  }
});

test("forge production explicit redeploy (same SHA) still builds", () => {
  const state = fixture();
  for (const dir of ["forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(
        state,
        {
          VERCEL_ENV: "production",
          VERCEL_GIT_COMMIT_REF: "main",
          VERCEL_GIT_PREVIOUS_SHA: state.commitSha,
        },
        dir,
      ),
      1,
      dir,
    );
    // Unknown previous SHA (e.g. outside the shallow clone) fails open.
    assert.equal(
      runIgnoredBuildStep(
        state,
        {
          VERCEL_ENV: "production",
          VERCEL_GIT_COMMIT_REF: "main",
          VERCEL_GIT_PREVIOUS_SHA: "missing",
        },
        dir,
      ),
      1,
      dir,
    );
  }
});

test("forge previews build when their runtime changed, skip on test-only", () => {
  const state = fixture();
  mkdirSync(join(state.cwd, "forge-worker", "test"), { recursive: true });
  writeFileSync(join(state.cwd, "forge-worker", "test", "api.test.js"), "// test\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "forge test only");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  assert.equal(runIgnoredBuildStep(state, {}, "forge-worker"), 0);

  mkdirSync(join(state.cwd, "forge-agent", "agent"), { recursive: true });
  writeFileSync(join(state.cwd, "forge-agent", "agent", "agent.ts"), "export {};\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "forge runtime");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  assert.equal(runIgnoredBuildStep(state, {}, "forge-agent"), 1);
});

test("backend previews skip on evidence-script-only changes", () => {
  const state = fixture();
  mkdirSync(join(state.cwd, "app", "scripts", "beta-evidence"), { recursive: true });
  writeFileSync(join(state.cwd, "app", "scripts", "beta-evidence", "s054.mjs"), "// evidence\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "evidence script only");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  assert.equal(runIgnoredBuildStep(state), 0);
  // Staging still always builds for SHA coherence.
  assert.equal(runIgnoredBuildStep(state, { VERCEL_GIT_COMMIT_REF: "staging" }), 1);
});

test("backend previews build when the knowledge-vendoring script changes", () => {
  const state = fixture();
  mkdirSync(join(state.cwd, "app", "scripts"), { recursive: true });
  writeFileSync(join(state.cwd, "app", "scripts", "vendor-knowledge-engine.js"), "// vendor\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "vendor script only");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  assert.equal(runIgnoredBuildStep(state), 1);
});

test("root-level markdown and test files skip previews in every project", () => {
  const state = fixture();
  writeFileSync(join(state.cwd, "app", "README.md"), "docs\n");
  writeFileSync(join(state.cwd, "app", "root.test.tsx"), "// test\n");
  writeFileSync(join(state.cwd, "web", "README.md"), "docs\n");
  writeFileSync(join(state.cwd, "web", "root.test.ts"), "// test\n");
  writeFileSync(join(state.cwd, "forge-agent", "README.md"), "docs\n");
  writeFileSync(join(state.cwd, "forge-worker", "README.md"), "docs\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "root docs and tests only");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  for (const dir of ["app", "web", "forge-agent", "forge-worker"]) {
    assert.equal(runIgnoredBuildStep(state, {}, dir), 0, dir);
  }
});

test("forge-agent previews build when the system prompt changes", () => {
  const state = fixture();
  mkdirSync(join(state.cwd, "forge-agent", "agent"), { recursive: true });
  writeFileSync(join(state.cwd, "forge-agent", "agent", "instructions.md"), "prompt\n");
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", "system prompt only");
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
  assert.equal(runIgnoredBuildStep(state, {}, "forge-agent"), 1);
});
