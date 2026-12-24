import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

  // Model a Vercel checkout of a feature branch: no local or remote main ref
  // exists unless a test adds one, so the first-push merge-base fallback
  // cannot fire by accident from the fixture's default branch name.
  git(cwd, "branch", "-m", "feature/example");

  return { cwd, previousSha, commitSha: git(cwd, "rev-parse", "HEAD") };
}

// Commit the given {relativePath: contents} files on top of the fixture and
// advance previousSha/commitSha to bracket exactly that commit.
function commitFiles(state, files, message) {
  for (const [relativePath, contents] of Object.entries(files)) {
    const absolutePath = join(state.cwd, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, contents);
  }
  git(state.cwd, "add", ".");
  git(state.cwd, "commit", "--quiet", "-m", message);
  state.previousSha = state.commitSha;
  state.commitSha = git(state.cwd, "rev-parse", "HEAD");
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

test("missing previous deployment commit fails open to a build without a main ref", () => {
  const state = fixture();
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }),
    1,
  );
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }, "web"),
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
    // Empty previous SHA on production fails open (no fallback off Preview).
    assert.equal(
      runIgnoredBuildStep(
        state,
        {
          VERCEL_ENV: "production",
          VERCEL_GIT_COMMIT_REF: "main",
          VERCEL_GIT_PREVIOUS_SHA: "",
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

test("backend previews skip on expanded non-runtime paths", () => {
  const state = fixture();
  commitFiles(
    state,
    {
      "app/.claude/skills/run-api/driver.mjs": "// agent skill driver\n",
      "app/jest.config.js": "// jest\n",
      "app/jest.integration.config.js": "// jest integration\n",
      "app/.env.example": "EXAMPLE=\n",
      "app/.gitignore": "dist/\n",
      "app/prisma/migrations/20261224000000_example/migration.sql": "-- sql\n",
      "app/prisma/migrations/migration_lock.toml": "# lock\n",
      "app/prisma/migration-manifest.json": "{}\n",
      "app/db/seed/seed.ts": "// seed entry\n",
      "app/modules/athena-eval/fixtures.ts": "// eval fixtures\n",
      "app/modules/athena-perf/budgets.ts": "// perf budgets\n",
      // Knowledge-engine trees the vendor script never copies and the
      // runtime loader never reads.
      "packages/knowledge-engine/agent-skills/skills/example/SKILL.md": "# skill\n",
      "packages/knowledge-engine/agent-skills/skills/example/run.py": "# py\n",
      "packages/knowledge-engine/pipelines/generation/example.py": "# py\n",
      "packages/knowledge-engine/docs/example.md": "# docs\n",
      "packages/knowledge-engine/legacy-archive/example.json": "{}\n",
    },
    "non-runtime only",
  );
  assert.equal(runIgnoredBuildStep(state), 0);
  // Staging still always builds for SHA coherence.
  assert.equal(runIgnoredBuildStep(state, { VERCEL_GIT_COMMIT_REF: "staging" }), 1);
});

test("backend previews build on vendored knowledge-engine inputs, schema, and db runtime", () => {
  const state = fixture();
  const runtimeCommits = [
    // taxonomy.md is markdown but is read at runtime by the loader.
    { "packages/knowledge-engine/knowledge/knowledge/trade-taxonomy/taxonomy.md": "# taxonomy\n" },
    { "packages/knowledge-engine/exports/json/costbook.json": "{}\n" },
    { "packages/knowledge-engine/schemas/example.json": "{}\n" },
    { "app/prisma/schema.prisma": "// schema\n" },
    // The seed exclusion must not hide db runtime modules.
    { "app/db/client.ts": "// client\n" },
    { "app/modules/athena-kernel/service.ts": "// runtime\n" },
  ];
  for (const files of runtimeCommits) {
    commitFiles(state, files, `runtime: ${Object.keys(files)[0]}`);
    assert.equal(runIgnoredBuildStep(state), 1, Object.keys(files)[0]);
  }
});

test("frontend previews skip on expanded non-runtime paths", () => {
  const state = fixture();
  commitFiles(
    state,
    {
      "web/eslint.config.mjs": "// eslint\n",
      "web/eslint-rules/no-silent-action-error.mjs": "// rule\n",
      "web/components.json": "{}\n",
      "web/.env.example": "EXAMPLE=\n",
      "web/.gitignore": ".next/\n",
    },
    "web non-runtime only",
  );
  assert.equal(runIgnoredBuildStep(state, {}, "web"), 0);
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_COMMIT_REF: "staging" }, "web"),
    1,
  );
});

test("frontend previews build on web runtime, public assets, build config, and shared domain", () => {
  const state = fixture();
  const runtimeCommits = [
    { "web/src/app/page.tsx": "// page\n" },
    { "web/public/logo.svg": "<svg/>\n" },
    { "web/next.config.ts": "// next config\n" },
    { "web/postcss.config.mjs": "// postcss\n" },
    { "app/domain/contracts.ts": "// shared contracts\n" },
  ];
  for (const files of runtimeCommits) {
    commitFiles(state, files, `runtime: ${Object.keys(files)[0]}`);
    assert.equal(runIgnoredBuildStep(state, {}, "web"), 1, Object.keys(files)[0]);
  }
});

test("frontend production deploys from main are never skipped as unchanged", () => {
  const state = fixture();
  // Docs-only diff vs the previous deployment: the previous deployment may
  // be an equivalent Preview, so Production must still build (backend parity).
  assert.equal(
    runIgnoredBuildStep(
      state,
      { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" },
      "web",
    ),
    1,
  );
});

test("first-push previews skip when the diff vs main is docs/tests-only", () => {
  const state = fixture();
  // origin/main at the fixture's initial commit; HEAD adds only README.md.
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }),
    0,
  );
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }, "web"),
    0,
  );
});

test("first-push previews build when the diff vs main touches runtime inputs", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  commitFiles(state, { "app/index.ts": "export const changed = true;\n" }, "runtime");
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }),
    1,
  );

  const webState = fixture();
  git(webState.cwd, "update-ref", "refs/remotes/origin/main", webState.previousSha);
  commitFiles(webState, { "web/src/app/page.tsx": "// page\n" }, "web runtime");
  assert.equal(
    runIgnoredBuildStep(webState, { VERCEL_GIT_PREVIOUS_SHA: "" }, "web"),
    1,
  );
});

test("first-push fallback still builds when only the vendor script changed vs main", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  commitFiles(
    state,
    { "app/scripts/vendor-knowledge-engine.js": "// vendor v2\n" },
    "vendor script",
  );
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }),
    1,
  );
});

test("first-push fallback never skips staging, production, or main", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  for (const dir of ["app", "web"]) {
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_GIT_COMMIT_REF: "staging" },
        dir,
      ),
      1,
      `${dir} staging`,
    );
    assert.equal(
      runIgnoredBuildStep(
        state,
        {
          VERCEL_GIT_PREVIOUS_SHA: "",
          VERCEL_ENV: "production",
          VERCEL_GIT_COMMIT_REF: "main",
        },
        dir,
      ),
      1,
      `${dir} production main`,
    );
    // Production environment off main is not a Preview: no fallback skip.
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_ENV: "production" },
        dir,
      ),
      1,
      `${dir} production non-main`,
    );
    // A Preview of main itself never uses the fallback.
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_GIT_COMMIT_REF: "main" },
        dir,
      ),
      1,
      `${dir} preview main`,
    );
  }
});

test("first-push preview at the main tip skips, unresolvable commit builds", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.commitSha);
  assert.equal(
    runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }),
    0,
  );
  assert.equal(
    runIgnoredBuildStep(state, {
      VERCEL_GIT_PREVIOUS_SHA: "",
      VERCEL_GIT_COMMIT_SHA: "missing",
    }),
    1,
  );
});

// Evidence/docs zero-deploy (wave2 item3): scenario scripts, docs, and
// workflow files must never build web/API (or forge) Previews, on later
// pushes and on a branch's first push alike. Staging still fails open to a
// build for SHA coherence; app/web production-from-main always builds,
// while forge production-from-main is path-filtered (#1577), so a
// non-runtime diff skips there too.
const evidenceDocsWorkflowFiles = {
  "app/scripts/beta-evidence/run.mjs": "// evidence runner\n",
  "app/scripts/beta-evidence/lib/scenario-session.mjs": "// scenario lib\n",
  "app/scripts/beta-evidence/s081-pricing-policy-evidence.mjs": "// scenario\n",
  "web/scripts/preview-smoke-check.mjs": "// web smoke script\n",
  "scripts/live-sprint-evidence-check.mjs": "// root evidence script\n",
  "scripts/__tests__/beta-evidence.test.mjs": "// evidence contract test\n",
  "tests/playwright/evidence-links.mjs": "// playwright evidence helper\n",
  "docs/architecture/S081_COMPLETION_EVIDENCE.md": "# evidence\n",
  "specs/README.md": "# specs\n",
  ".github/workflows/beta-evidence.yml": "name: beta-evidence\n",
};

test("evidence/docs/workflow-only previews skip in every project", () => {
  const state = fixture();
  commitFiles(state, evidenceDocsWorkflowFiles, "evidence docs workflow only");
  for (const dir of ["app", "web", "forge-agent", "forge-worker"]) {
    assert.equal(runIgnoredBuildStep(state, {}, dir), 0, dir);
    // Staging runtime coherence: never skip there.
    assert.equal(
      runIgnoredBuildStep(state, { VERCEL_GIT_COMMIT_REF: "staging" }, dir),
      1,
      `${dir} staging`,
    );
    // app/web production-from-main always builds; forge production is
    // path-filtered (#1577) and this diff touches no forge runtime input.
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" },
        dir,
      ),
      dir.startsWith("forge-") ? 0 : 1,
      `${dir} production main`,
    );
  }
});

test("workflow-only previews skip in every project", () => {
  const state = fixture();
  commitFiles(
    state,
    { ".github/workflows/beta-evidence.yml": "name: beta-evidence\n" },
    "workflow only",
  );
  for (const dir of ["app", "web", "forge-agent", "forge-worker"]) {
    assert.equal(runIgnoredBuildStep(state, {}, dir), 0, dir);
  }
});

test("evidence changes bundled with runtime changes still build web and API", () => {
  const state = fixture();
  commitFiles(
    state,
    {
      ...evidenceDocsWorkflowFiles,
      "app/index.ts": "export const changed = true;\n",
      "web/src/app/page.tsx": "// page\n",
    },
    "evidence plus runtime",
  );
  assert.equal(runIgnoredBuildStep(state), 1);
  assert.equal(runIgnoredBuildStep(state, {}, "web"), 1);
});

test("first-push evidence/docs/workflow previews skip in every project", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  commitFiles(state, evidenceDocsWorkflowFiles, "evidence docs workflow only");
  for (const dir of ["app", "web", "forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }, dir),
      0,
      dir,
    );
  }
});

test("forge first-push fallback never skips staging, production, main, or runtime", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  for (const dir of ["forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_GIT_COMMIT_REF: "staging" },
        dir,
      ),
      1,
      `${dir} staging`,
    );
    assert.equal(
      runIgnoredBuildStep(
        state,
        {
          VERCEL_GIT_PREVIOUS_SHA: "",
          VERCEL_ENV: "production",
          VERCEL_GIT_COMMIT_REF: "main",
        },
        dir,
      ),
      1,
      `${dir} production main`,
    );
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_ENV: "production" },
        dir,
      ),
      1,
      `${dir} production non-main`,
    );
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_GIT_COMMIT_REF: "main" },
        dir,
      ),
      1,
      `${dir} preview main`,
    );
  }
  // Runtime diff vs main on first push still builds each forge project.
  commitFiles(
    state,
    {
      "forge-agent/agent/agent.ts": "export {};\n",
      "forge-worker/api/cron.js": "// cron\n",
    },
    "forge runtime",
  );
  for (const dir of ["forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }, dir),
      1,
      `${dir} runtime`,
    );
  }
});

test("forge first-push without a main ref fails open to a build", () => {
  const state = fixture();
  for (const dir of ["forge-agent", "forge-worker"]) {
    assert.equal(
      runIgnoredBuildStep(state, { VERCEL_GIT_PREVIOUS_SHA: "" }, dir),
      1,
      dir,
    );
  }
});

test("existing preview with unresolvable previous SHA fails open in every project", () => {
  const state = fixture();
  git(state.cwd, "update-ref", "refs/remotes/origin/main", state.previousSha);
  commitFiles(state, evidenceDocsWorkflowFiles, "evidence docs workflow only");
  for (const dir of ["app", "web", "forge-agent", "forge-worker"]) {
    // Non-empty but unresolvable: a previous deployment exists outside the
    // shallow clone, so the merge-base fallback must not skip the build.
    assert.equal(
      runIgnoredBuildStep(
        state,
        { VERCEL_GIT_PREVIOUS_SHA: "0123456789abcdef0123456789abcdef01234567" },
        dir,
      ),
      1,
      dir,
    );
  }
});
