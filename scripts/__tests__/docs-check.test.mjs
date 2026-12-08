import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateOwnership,
  formatReport,
  getChangedFiles,
  getVersionOnlyCandidateDiffs,
  isVersionOnlyDiff,
  loadOwnershipConfig,
  parseArgs,
  pathMatches,
  resolveBaseRef,
} from "../docs-check-lib.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "./sprint-backlog.test.mjs";

function writeTempConfig(contents) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tradeos-docs-check-"));
  const filePath = path.join(directory, "DOC_OWNERSHIP.yml");
  fs.writeFileSync(filePath, contents);
  return filePath;
}

function loadTempConfig(contents) {
  return loadOwnershipConfig(writeTempConfig(contents));
}

const config = {
  rules: [
    { paths: ["app/prisma/schema.prisma"], requires: ["docs/DOMAIN_MODEL.md"], explanation: "schema" },
    { paths: ["app/modules/jobs/**"], requires: ["docs/modules/jobs-and-scheduling.md"], explanation: "jobs" },
    {
      paths: ["app/modules/crm/**"],
      requires: ["docs/modules/crm.md", "docs/API_REFERENCE.md", "docs/DOMAIN_MODEL.md", "docs/CURRENT_STATE.md"],
      explanation: "crm",
    },
    { paths: ["app/domain/contracts.ts"], requires: ["docs/RBAC_MATRIX.md", "docs/WORKFLOW_LIFECYCLES.md"], explanation: "contracts" },
    {
      paths: ["docs/ROADMAP.md"],
      requires: ["docs/ENGINEERING_COMMAND_CENTER.md"],
      explanation: "roadmap",
    },
    {
      paths: ["AGENTS.md", "docs/agent-prompts/**"],
      requires: ["docs/REPOSITORY_GOVERNANCE.md", "docs/ENGINEERING_COMMAND_CENTER.md"],
      explanation: "governance",
    },
    {
      paths: ["docs/README.md", "docs/DOC_OWNERSHIP.yml"],
      requires: ["docs/REPOSITORY_GOVERNANCE.md", "docs/ENGINEERING_COMMAND_CENTER.md"],
      explanation: "hierarchy",
    },
  ],
  exemptions: [{ paths: ["app/tests/**"], reason: "tests only" }],
};

test("exact-path matching works", () => {
  const result = evaluateOwnership({
    changedFiles: ["app/prisma/schema.prisma", "docs/DOMAIN_MODEL.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, ["docs/DOMAIN_MODEL.md"]);
  assert.deepEqual(result.missingDocs, []);
});

test("glob matching works", () => {
  const result = evaluateOwnership({
    changedFiles: ["app/modules/jobs/service.ts"],
    config,
  });
  assert.deepEqual(result.requiredDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.missingDocs, ["docs/modules/jobs-and-scheduling.md"]);
});

test("phase-3 scenario: backend change without required docs fails", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - app/modules/jobs/**
    requires:
      - docs/modules/jobs-and-scheduling.md
exemptions: []
`);
  const result = evaluateOwnership({
    changedFiles: ["app/modules/jobs/service.ts"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.missingDocs, ["docs/modules/jobs-and-scheduling.md"]);
});

test("phase-3 scenario: backend change with required docs passes", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - app/modules/jobs/**
    requires:
      - docs/modules/jobs-and-scheduling.md
exemptions: []
`);
  const result = evaluateOwnership({
    changedFiles: ["app/modules/jobs/service.ts", "docs/modules/jobs-and-scheduling.md"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.missingDocs, []);
});

test("ai estimator controller and rate-limit changes require ai-assist docs", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - app/modules/ai-estimate-assist/**
      - app/backend/controllers/aiEstimateAssist.controller.ts
      - app/backend/middleware/aiEstimateRateLimit.ts
      - app/backend/routes/aiEstimateAssist.routes.ts
    requires:
      - docs/modules/ai-estimate-assist.md
      - docs/API_REFERENCE.md
      - docs/CURRENT_STATE.md
exemptions: []
`);
  const result = evaluateOwnership({
    changedFiles: ["app/backend/controllers/aiEstimateAssist.controller.ts", "app/backend/middleware/aiEstimateRateLimit.ts"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, ["docs/API_REFERENCE.md", "docs/CURRENT_STATE.md", "docs/modules/ai-estimate-assist.md"]);
  assert.deepEqual(result.missingDocs, ["docs/API_REFERENCE.md", "docs/CURRENT_STATE.md", "docs/modules/ai-estimate-assist.md"]);
});

test("multiple matching rules union required docs", () => {
  const result = evaluateOwnership({
    changedFiles: ["app/modules/jobs/service.ts", "app/domain/contracts.ts", "docs/modules/jobs-and-scheduling.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, [
    "docs/RBAC_MATRIX.md",
    "docs/WORKFLOW_LIFECYCLES.md",
    "docs/modules/jobs-and-scheduling.md",
  ]);
  assert.deepEqual(result.missingDocs, ["docs/RBAC_MATRIX.md", "docs/WORKFLOW_LIFECYCLES.md"]);
});

test("no required docs when no rules match", () => {
  const result = evaluateOwnership({
    changedFiles: ["web/public/logo.svg"],
    config,
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
});

test("exemption suppresses a rule when every triggering file is exempt", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - .github/workflows/**
    requires:
      - docs/README.md
exemptions:
  - paths:
      - .github/workflows/dependency-review.yml
    reason: version-only wrapper
`);
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
  assert.equal(result.suppressedRules.length, 1);
});

test("exemption does not suppress a rule when a non-exempt file also triggers it", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - .github/workflows/**
    requires:
      - docs/README.md
exemptions:
  - paths:
      - .github/workflows/dependency-review.yml
    reason: version-only wrapper
`);
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml", ".github/workflows/ci.yml"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, ["docs/README.md"]);
  assert.deepEqual(result.missingDocs, ["docs/README.md"]);
  assert.deepEqual(result.suppressedRules, []);
});

test("exemption does not suppress a rule triggered only by non-exempt files", () => {
  const result = evaluateOwnership({
    changedFiles: ["app/modules/jobs/service.ts", "app/tests/jobs.test.ts"],
    config,
  });
  assert.deepEqual(result.requiredDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.missingDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.suppressedRules, []);
});

test("report lists suppressed rules", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - .github/workflows/**
    requires:
      - docs/README.md
exemptions:
  - paths:
      - .github/workflows/dependency-review.yml
    reason: version-only wrapper
`);
  const report = formatReport({
    baseRef: "origin/main",
    result: evaluateOwnership({
      changedFiles: [".github/workflows/dependency-review.yml"],
      config: tempConfig,
    }),
  });
  assert.match(report, /Suppressed ownership rules/);
  assert.match(report, /Result: PASS/);
});

test("docs-only module edits do not require docs README", () => {
  const result = evaluateOwnership({
    changedFiles: ["docs/modules/projects.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
});

test("phase-3 scenario: harmless module-doc edit does not require docs README", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - .github/workflows/**
    requires:
      - docs/README.md
  - paths:
      - app/modules/jobs/**
    requires:
      - docs/modules/jobs-and-scheduling.md
exemptions: []
`);
  const result = evaluateOwnership({
    changedFiles: ["docs/modules/jobs-and-scheduling.md"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
});

test("roadmap changes require command center update", () => {
  const result = evaluateOwnership({
    changedFiles: ["docs/ROADMAP.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, ["docs/ENGINEERING_COMMAND_CENTER.md"]);
  assert.deepEqual(result.missingDocs, ["docs/ENGINEERING_COMMAND_CENTER.md"]);
});

test("governance workflow changes require governance docs and command center", () => {
  const result = evaluateOwnership({
    changedFiles: ["AGENTS.md", "docs/REPOSITORY_GOVERNANCE.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, [
    "docs/ENGINEERING_COMMAND_CENTER.md",
    "docs/REPOSITORY_GOVERNANCE.md",
  ]);
  assert.deepEqual(result.missingDocs, ["docs/ENGINEERING_COMMAND_CENTER.md"]);
});

test("session handoff edits do not require unrelated docs by themselves", () => {
  const result = evaluateOwnership({
    changedFiles: ["docs/SESSION_HANDOFF.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
});

test("source-of-truth hierarchy changes require governance docs and command center", () => {
  const result = evaluateOwnership({
    changedFiles: ["docs/README.md", "docs/REPOSITORY_GOVERNANCE.md"],
    config,
  });
  assert.deepEqual(result.requiredDocs, [
    "docs/ENGINEERING_COMMAND_CENTER.md",
    "docs/REPOSITORY_GOVERNANCE.md",
  ]);
  assert.deepEqual(result.missingDocs, ["docs/ENGINEERING_COMMAND_CENTER.md"]);
});

test("all required docs changed passes", () => {
  const result = evaluateOwnership({
    changedFiles: ["app/domain/contracts.ts", "docs/RBAC_MATRIX.md", "docs/WORKFLOW_LIFECYCLES.md"],
    config,
  });
  assert.deepEqual(result.missingDocs, []);
});

test("malformed YAML config throws", () => {
  const filePath = writeTempConfig("rules: nope");
  assert.throws(() => loadOwnershipConfig(filePath), /must be an array/);
});

test("phase-3 scenario: malformed ownership configuration fails clearly", () => {
  const filePath = writeTempConfig(`
rules:
  - paths:
      - app/modules/jobs/**
    requires: nope
exemptions: []
`);
  assert.throws(() => loadOwnershipConfig(filePath), /rules\[0\]\.requires must be a non-empty string array/);
});

test("base-ref resolution respects explicit and CI base refs", () => {
  assert.equal(resolveBaseRef({ argsBase: "feature/base", env: {}, git: () => "" }), "feature/base");
  assert.equal(resolveBaseRef({ env: { GITHUB_BASE_REF: "main" }, git: () => "" }), "origin/main");
});

test("path matcher supports exact and glob", () => {
  assert.equal(pathMatches("app/modules/jobs/service.ts", "app/modules/jobs/**"), true);
  assert.equal(pathMatches("docs/README.md", "docs/README.md"), true);
  assert.equal(pathMatches("web/src/app/page.tsx", "app/modules/jobs/**"), false);
});

test("help parser handles help flag", () => {
  assert.deepEqual(parseArgs(["--help"]), { help: true, base: null });
});

test("report marks failures clearly", () => {
  const report = formatReport({
    baseRef: "origin/main",
    result: evaluateOwnership({
      changedFiles: ["app/modules/jobs/service.ts"],
      config,
    }),
  });
  assert.match(report, /Missing documentation updates/);
  assert.match(report, /Result: FAIL/);
});

test("changed files include committed, staged, unstaged, and untracked paths", () => {
  const responses = new Map([
    ["diff --name-status -M origin/main...HEAD", "M\tapp/domain/contracts.ts\n"],
    ["diff --name-status -M --cached", "M\tdocs/RBAC_MATRIX.md\n"],
    ["diff --name-status -M", "M\tdocs/WORKFLOW_LIFECYCLES.md\n"],
    ["ls-files --others --exclude-standard", "docs/new-file.md\n"],
  ]);
  const git = (args) => responses.get(args.join(" ")) ?? "";
  assert.deepEqual(getChangedFiles("origin/main", git), [
    "app/domain/contracts.ts",
    "docs/RBAC_MATRIX.md",
    "docs/WORKFLOW_LIFECYCLES.md",
    "docs/new-file.md",
  ]);
});

test("rename within same owned path requires the same docs", () => {
  const result = evaluateOwnership({
    changedFiles: [
      "app/modules/jobs/service.ts",
      "app/modules/jobs/service-renamed.ts",
      "docs/modules/jobs-and-scheduling.md",
    ],
    config,
  });
  assert.deepEqual(result.requiredDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.missingDocs, []);
});

test("phase-3 scenario: renamed source file checks both old and new paths", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - app/modules/jobs/**
    requires:
      - docs/modules/jobs-and-scheduling.md
  - paths:
      - app/modules/crm/**
    requires:
      - docs/modules/crm.md
      - docs/API_REFERENCE.md
exemptions: []
`);
  const result = evaluateOwnership({
    changedFiles: [
      "app/modules/jobs/service.ts",
      "app/modules/crm/service.ts",
      "docs/modules/jobs-and-scheduling.md",
      "docs/modules/crm.md",
      "docs/API_REFERENCE.md",
    ],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, [
    "docs/API_REFERENCE.md",
    "docs/modules/crm.md",
    "docs/modules/jobs-and-scheduling.md",
  ]);
  assert.deepEqual(result.missingDocs, []);
});

test("rename across ownership boundaries unions old and new path requirements", () => {
  const result = evaluateOwnership({
    changedFiles: [
      "app/modules/jobs/service.ts",
      "app/modules/crm/service.ts",
      "docs/modules/jobs-and-scheduling.md",
      "docs/modules/crm.md",
      "docs/API_REFERENCE.md",
      "docs/DOMAIN_MODEL.md",
      "docs/CURRENT_STATE.md",
    ],
    config,
  });
  assert.deepEqual(result.requiredDocs, [
    "docs/API_REFERENCE.md",
    "docs/CURRENT_STATE.md",
    "docs/DOMAIN_MODEL.md",
    "docs/modules/crm.md",
    "docs/modules/jobs-and-scheduling.md",
  ]);
  assert.deepEqual(result.missingDocs, []);
});

test("old-path rule is still enforced for renames", () => {
  const result = evaluateOwnership({
    changedFiles: [
      "app/modules/jobs/service.ts",
      "app/modules/crm/service.ts",
      "docs/modules/crm.md",
      "docs/API_REFERENCE.md",
      "docs/DOMAIN_MODEL.md",
      "docs/CURRENT_STATE.md",
    ],
    config,
  });
  assert.deepEqual(result.missingDocs, ["docs/modules/jobs-and-scheduling.md"]);
});

test("new-path rule is enforced for renames", () => {
  const result = evaluateOwnership({
    changedFiles: [
      "app/modules/jobs/service.ts",
      "app/modules/crm/service.ts",
      "docs/modules/jobs-and-scheduling.md",
    ],
    config,
  });
  assert.deepEqual(result.missingDocs, [
    "docs/API_REFERENCE.md",
    "docs/CURRENT_STATE.md",
    "docs/DOMAIN_MODEL.md",
    "docs/modules/crm.md",
  ]);
});

test("exact rename and modified rename entries are both parsed", () => {
  const responses = new Map([
    ["diff --name-status -M origin/main...HEAD", "R100\tapp/modules/jobs/service.ts\tapp/modules/jobs/service-renamed.ts\nR087\tapp/modules/crm/service.ts\tapp/modules/crm/service-v2.ts\n"],
    ["diff --name-status -M --cached", ""],
    ["diff --name-status -M", ""],
    ["ls-files --others --exclude-standard", ""],
  ]);
  const git = (args) => responses.get(args.join(" ")) ?? "";
  assert.deepEqual(getChangedFiles("origin/main", git), [
    "app/modules/crm/service-v2.ts",
    "app/modules/crm/service.ts",
    "app/modules/jobs/service-renamed.ts",
    "app/modules/jobs/service.ts",
  ]);
});

test("malformed rename input fails clearly", () => {
  const responses = new Map([
    ["diff --name-status -M origin/main...HEAD", "R100\tapp/modules/jobs/service.ts\n"],
    ["diff --name-status -M --cached", ""],
    ["diff --name-status -M", ""],
    ["ls-files --others --exclude-standard", ""],
  ]);
  const git = (args) => responses.get(args.join(" ")) ?? "";
  assert.throws(() => getChangedFiles("origin/main", git), /Malformed rename\/copy git diff --name-status line/);
});

test("phase-3 scenario: no matching rule follows documented behavior", () => {
  const tempConfig = loadTempConfig(`
rules:
  - paths:
      - app/modules/jobs/**
    requires:
      - docs/modules/jobs-and-scheduling.md
exemptions: []
`);
  const result = evaluateOwnership({
    changedFiles: ["web/public/logo.svg"],
    config: tempConfig,
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
  assert.match(
    formatReport({ baseRef: "origin/main", result }),
    /Required documentation files: none/,
  );
});

test("multiple simultaneous renames include every old and new path", () => {
  const responses = new Map([
    [
      "diff --name-status -M origin/main...HEAD",
      "R100\tapp/modules/jobs/service.ts\tapp/modules/jobs/service-renamed.ts\nR091\tapp/modules/crm/service.ts\tapp/modules/crm/service-v2.ts\nR100\tapp/domain/contracts.ts\tapp/domain/contracts-renamed.ts\n",
    ],
    ["diff --name-status -M --cached", ""],
    ["diff --name-status -M", ""],
    ["ls-files --others --exclude-standard", ""],
  ]);
  const git = (args) => responses.get(args.join(" ")) ?? "";
  assert.deepEqual(getChangedFiles("origin/main", git), [
    "app/domain/contracts-renamed.ts",
    "app/domain/contracts.ts",
    "app/modules/crm/service-v2.ts",
    "app/modules/crm/service.ts",
    "app/modules/jobs/service-renamed.ts",
    "app/modules/jobs/service.ts",
  ]);
});

// --- Version-only workflow exemption (Dec 7, 2026 founder decision, option (a)) ---

function versionOnlyConfig() {
  return loadTempConfig(`
rules:
  - paths:
      - .github/workflows/**
    requires:
      - docs/README.md
      - docs/REPOSITORY_GOVERNANCE.md
      - docs/ENGINEERING_COMMAND_CENTER.md
  - paths:
      - app/modules/jobs/**
    requires:
      - docs/modules/jobs-and-scheduling.md
versionOnlyExemptions:
  - paths:
      - .github/workflows/**
    reason: version-only Dependabot bumps change no workflow behavior
`);
}

const versionOnlyDiff = `diff --git a/.github/workflows/dependency-review.yml b/.github/workflows/dependency-review.yml
index 1111111..2222222 100644
--- a/.github/workflows/dependency-review.yml
+++ b/.github/workflows/dependency-review.yml
@@ -10,7 +10,7 @@ jobs:
     runs-on: ubuntu-latest
-      - uses: actions/dependency-review-action@v5.0.0
+      - uses: actions/dependency-review-action@v5.0.1
`;

const multiActionVersionOnlyDiff = `diff --git a/.github/workflows/verify-repository.yml b/.github/workflows/verify-repository.yml
index 1111111..2222222 100644
--- a/.github/workflows/verify-repository.yml
+++ b/.github/workflows/verify-repository.yml
@@ -1,6 +1,6 @@ jobs:
-      - uses: actions/checkout@v4
-      - uses: actions/setup-node@v7.1.0
+      - uses: actions/checkout@v5
+      - uses: actions/setup-node@v7.2.0
`;

const behaviorChangeDiff = `diff --git a/.github/workflows/dependency-review.yml b/.github/workflows/dependency-review.yml
index 1111111..2222222 100644
--- a/.github/workflows/dependency-review.yml
+++ b/.github/workflows/dependency-review.yml
@@ -10,7 +10,7 @@ jobs:
-      - uses: actions/dependency-review-action@v5.0.0
+      - uses: actions/dependency-review-action@v5.0.1
-      run: npm test
+      run: npm run test:integration
`;

// Two steps swap actions: step 1's checkout becomes setup-node and step 2's
// setup-node becomes checkout. The file-wide action inventory is unchanged,
// but execution order and each step's inputs change, so this is not
// version-only.
const swappedActionsDiff = `diff --git a/.github/workflows/verify-repository.yml b/.github/workflows/verify-repository.yml
index 1111111..2222222 100644
--- a/.github/workflows/verify-repository.yml
+++ b/.github/workflows/verify-repository.yml
@@ -1,6 +1,6 @@ jobs:
-      - uses: actions/checkout@v7.0.1
-      - uses: actions/setup-node@v7.2.0
+      - uses: actions/setup-node@v7.3.0
+      - uses: actions/checkout@v7.0.2
`;

const runOnlyChangeDiff = `diff --git a/.github/workflows/dependency-review.yml b/.github/workflows/dependency-review.yml
index 1111111..2222222 100644
--- a/.github/workflows/dependency-review.yml
+++ b/.github/workflows/dependency-review.yml
@@ -10,7 +10,7 @@ jobs:
-      run: npm test
+      run: npm run test:integration
`;

const sameVersionDiff = `diff --git a/.github/workflows/dependency-review.yml b/.github/workflows/dependency-review.yml
index 1111111..2222222 100644
--- a/.github/workflows/dependency-review.yml
+++ b/.github/workflows/dependency-review.yml
@@ -10,7 +10,7 @@ jobs:
-      - uses: actions/checkout@v4
+       - uses: actions/checkout@v4
`;

const shaPinDiff = `diff --git a/.github/workflows/dependency-review.yml b/.github/workflows/dependency-review.yml
index 1111111..2222222 100644
--- a/.github/workflows/dependency-review.yml
+++ b/.github/workflows/dependency-review.yml
@@ -10,7 +10,7 @@ jobs:
-      - uses: actions/checkout@abc123def456 # v4
+      - uses: actions/checkout@def456abc123 # v4.1.0
`;

const newFileDiff = `diff --git a/.github/workflows/new-workflow.yml b/.github/workflows/new-workflow.yml
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/.github/workflows/new-workflow.yml
@@ -0,0 +1,3 @@
+name: New workflow
+on: [push]
+      - uses: actions/checkout@v4
`;

const realWorldCheckoutBumpDiff = `diff --git a/.github/workflows/deploy-migrations.yml b/.github/workflows/deploy-migrations.yml
index cadd40c1..66bf92c8 100644
--- a/.github/workflows/deploy-migrations.yml
+++ b/.github/workflows/deploy-migrations.yml
@@ -56 +56 @@ jobs:
-      - uses: actions/checkout@v7.0.1
+      - uses: actions/checkout@v7.0.2
`;

test("isVersionOnlyDiff accepts a single version-pin bump", () => {
  assert.equal(isVersionOnlyDiff(versionOnlyDiff), true);
});

test("isVersionOnlyDiff accepts the real deploy-migrations checkout bump", () => {
  assert.equal(isVersionOnlyDiff(realWorldCheckoutBumpDiff), true);
});

test("isVersionOnlyDiff accepts several version-pin bumps in one file", () => {
  assert.equal(isVersionOnlyDiff(multiActionVersionOnlyDiff), true);
});

test("isVersionOnlyDiff rejects a version bump bundled with a behavior change", () => {
  assert.equal(isVersionOnlyDiff(behaviorChangeDiff), false);
});

test("isVersionOnlyDiff rejects actions swapped across steps", () => {
  assert.equal(isVersionOnlyDiff(swappedActionsDiff), false);
});

test("isVersionOnlyDiff rejects a non-version workflow change", () => {
  assert.equal(isVersionOnlyDiff(runOnlyChangeDiff), false);
});

test("isVersionOnlyDiff rejects a same-version (whitespace-only) change", () => {
  assert.equal(isVersionOnlyDiff(sameVersionDiff), false);
});

test("isVersionOnlyDiff rejects SHA-pinned action bumps", () => {
  assert.equal(isVersionOnlyDiff(shaPinDiff), false);
});

test("isVersionOnlyDiff rejects a new workflow file", () => {
  assert.equal(isVersionOnlyDiff(newFileDiff), false);
});

test("isVersionOnlyDiff rejects an empty diff", () => {
  assert.equal(isVersionOnlyDiff(""), false);
  assert.equal(isVersionOnlyDiff(undefined), false);
});

test("version-only workflow bump passes without the owning docs", () => {
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml"],
    config: versionOnlyConfig(),
    fileDiffs: { ".github/workflows/dependency-review.yml": versionOnlyDiff },
  });
  assert.deepEqual(result.requiredDocs, []);
  assert.deepEqual(result.missingDocs, []);
  assert.equal(result.suppressedRules.length, 1);
  assert.deepEqual(result.versionOnlyExemptedFiles, [".github/workflows/dependency-review.yml"]);
});

test("behavior-changing workflow edit still requires the owning docs", () => {
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml"],
    config: versionOnlyConfig(),
    fileDiffs: { ".github/workflows/dependency-review.yml": behaviorChangeDiff },
  });
  assert.deepEqual(result.missingDocs, [
    "docs/ENGINEERING_COMMAND_CENTER.md",
    "docs/README.md",
    "docs/REPOSITORY_GOVERNANCE.md",
  ]);
  assert.deepEqual(result.versionOnlyExemptedFiles, []);
  assert.deepEqual(result.suppressedRules, []);
});

test("actions swapped across steps still require the owning docs", () => {
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/verify-repository.yml"],
    config: versionOnlyConfig(),
    fileDiffs: { ".github/workflows/verify-repository.yml": swappedActionsDiff },
  });
  assert.deepEqual(result.missingDocs, [
    "docs/ENGINEERING_COMMAND_CENTER.md",
    "docs/README.md",
    "docs/REPOSITORY_GOVERNANCE.md",
  ]);
  assert.deepEqual(result.versionOnlyExemptedFiles, []);
  assert.deepEqual(result.suppressedRules, []);
});

test("version-only bump bundled with a behavior change still requires the owning docs", () => {
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml", ".github/workflows/verify-repository.yml"],
    config: versionOnlyConfig(),
    fileDiffs: {
      ".github/workflows/dependency-review.yml": versionOnlyDiff,
      ".github/workflows/verify-repository.yml": behaviorChangeDiff,
    },
  });
  assert.deepEqual(result.missingDocs, [
    "docs/ENGINEERING_COMMAND_CENTER.md",
    "docs/README.md",
    "docs/REPOSITORY_GOVERNANCE.md",
  ]);
  assert.deepEqual(result.suppressedRules, []);
});

test("version-only bump does not waive unrelated ownership requirements", () => {
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml", "app/modules/jobs/service.ts"],
    config: versionOnlyConfig(),
    fileDiffs: { ".github/workflows/dependency-review.yml": versionOnlyDiff },
  });
  assert.deepEqual(result.requiredDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.deepEqual(result.missingDocs, ["docs/modules/jobs-and-scheduling.md"]);
  assert.equal(result.suppressedRules.length, 1);
});

test("workflow bump with no diff available is not exempt (fail-safe)", () => {
  const result = evaluateOwnership({
    changedFiles: [".github/workflows/dependency-review.yml"],
    config: versionOnlyConfig(),
  });
  assert.deepEqual(result.missingDocs, [
    "docs/ENGINEERING_COMMAND_CENTER.md",
    "docs/README.md",
    "docs/REPOSITORY_GOVERNANCE.md",
  ]);
});

test("report lists version-only exempted files", () => {
  const report = formatReport({
    baseRef: "origin/main",
    result: evaluateOwnership({
      changedFiles: [".github/workflows/dependency-review.yml"],
      config: versionOnlyConfig(),
      fileDiffs: { ".github/workflows/dependency-review.yml": versionOnlyDiff },
    }),
  });
  assert.match(report, /Version-only changes/);
  assert.match(report, /\.github\/workflows\/dependency-review\.yml/);
  assert.match(report, /Result: PASS/);
});

test("getVersionOnlyCandidateDiffs reads diffs only for candidate files", () => {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(" "));
    if (args.includes(".github/workflows/dependency-review.yml")) {
      return versionOnlyDiff;
    }
    return "";
  };
  const fileDiffs = getVersionOnlyCandidateDiffs({
    baseRef: "origin/main",
    changedFiles: [".github/workflows/dependency-review.yml", "app/modules/jobs/service.ts"],
    config: versionOnlyConfig(),
    git,
  });
  assert.deepEqual(Object.keys(fileDiffs), [".github/workflows/dependency-review.yml"]);
  assert.match(fileDiffs[".github/workflows/dependency-review.yml"], /v5\.0\.1/);
  assert.equal(
    calls.some((call) => call.includes("app/modules/jobs/service.ts")),
    false,
  );
});

test("malformed versionOnlyExemptions config throws", () => {
  const filePath = writeTempConfig(`
rules:
  - paths:
      - .github/workflows/**
    requires:
      - docs/README.md
versionOnlyExemptions:
  - paths:
      - .github/workflows/**
`);
  assert.throws(() => loadOwnershipConfig(filePath), /versionOnlyExemptions\[0\]\.reason must be a non-empty string/);
});
