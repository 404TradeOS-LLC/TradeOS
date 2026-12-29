import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(relativePath) {
  return fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");
}

test("solo-maintainer policy has an explicit founder exception", () => {
  const adr = read("docs/decisions/ADR-009-solo-maintainer-founder-merge-exception.md");
  const agents = read("AGENTS.md");
  const governance = read("docs/REPOSITORY_GOVERNANCE.md");

  assert.match(adr, /Status: Accepted/);
  assert.match(adr, /founder may explicitly\s+authorize/);
  assert.match(agents, /Solo-maintainer founder merge exception/);
  assert.match(governance, /ADR-009/);
  assert.match(governance, /require_extra_approval_for_unattributed_changes: false/);
});

test("founder exception preserves non-waivable technical gates", () => {
  const adr = read("docs/decisions/ADR-009-solo-maintainer-founder-merge-exception.md");
  const governance = read("docs/REPOSITORY_GOVERNANCE.md");
  const template = read(".github/pull_request_template.md");

  for (const document of [adr, governance, template]) {
    assert.match(document, /required checks/i);
  }
  assert.match(adr, /must not add a broad\s+bypass/i);
  assert.match(governance, /conversation resolution/i);
  assert.match(template, /self-review is not described as independent approval/i);
});

test("component-only and runner changes execute the Web browser gate", async () => {
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { default: yaml } = await import("js-yaml");
  const workflow = yaml.load(read(".github/workflows/verify-repository.yml"));
  const script = workflow.jobs.changes.steps.find((step) => step.id === "scope").run;
  const directory = fs.mkdtempSync(path.join(tmpdir(), "tradeos-scope-"));
  const cwd = path.join(directory, "repo");
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    git("init", "-q");
    fs.writeFileSync(path.join(cwd, "seed.txt"), "base\n");
    // Scope detection lives in scripts/ci-scope.mjs (fail-closed); seed it
    // into the fixture repo so the workflow step can invoke it.
    fs.mkdirSync(path.join(cwd, "scripts"), { recursive: true });
    fs.copyFileSync(new URL("../ci-scope.mjs", import.meta.url), path.join(cwd, "scripts/ci-scope.mjs"));
    git("add", ".");
    git("-c", "user.name=Scope Test", "-c", "user.email=scope@example.invalid", "commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/scope-base", base);
    for (const [file, expected] of [
      ["tests/components/example.spec.ts", true],
      ["playwright.components.config.ts", true],
      ["package.json", true],
      ["package-lock.json", true],
      [".github/workflows/verify-repository.yml", true],
      ["web/src/example.ts", true],
      ["docs/example.md", false],
      ["app/example.ts", false],
    ]) {
      git("reset", "--hard", base);
      const target = path.join(cwd, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "changed\n");
      git("add", ".");
      git("-c", "user.name=Scope Test", "-c", "user.email=scope@example.invalid", "commit", "-qm", file);
      const output = path.join(directory, "output");
      fs.writeFileSync(output, "");
      execFileSync("bash", ["-c", script], { cwd, env: { ...process.env, EVENT_NAME: "pull_request", BASE_REF: "scope-base", GITHUB_OUTPUT: output } });
      assert.match(fs.readFileSync(output, "utf8"), new RegExp(`web=${expected}\\n`), file);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("PR maintenance canonicalizes numeric workflow_dispatch input and rejects malformed PR identifiers", async () => {
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { default: yaml } = await import("js-yaml");
  const workflow = yaml.load(read(".github/workflows/pr-maintenance.yml"));
  const steps = workflow.jobs.rebase.steps;
  const validate = steps.find((step) => step.id === "pr");
  assert.ok(validate?.run, "PR maintenance must have a validation script");
  const normalizedRef = "$" + "{{ steps.pr.outputs.pr_number }}";
  assert.equal(steps.find((step) => step.name === "Rebase pull request branch onto main").env.PR_NUMBER, normalizedRef);
  assert.equal(steps.find((step) => step.name === "Report updated head").env.PR_NUMBER, normalizedRef);

  const directory = fs.mkdtempSync(path.join(tmpdir(), "tradeos-pr-maintenance-"));
  const fakeBin = path.join(directory, "bin");
  fs.mkdirSync(fakeBin);
  fs.writeFileSync(
    path.join(fakeBin, "gh"),
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      "printf '%s\\n' \"$3\" >> \"$GH_CAPTURE\"",
      "if [ \"$3\" != \"961\" ]; then exit 61; fi",
      "case \"$*\" in",
      "  *baseRefName*) printf 'main\\n' ;;",
      "  *headRepository*) printf '404TradeOS-LLC/TradeOS\\n' ;;",
      "  *'--json state'*) printf 'OPEN\\n' ;;",
      "  *) exit 62 ;;",
      "esac",
    ].join("\n") + "\n",
    { mode: 0o755 },
  );
  try {
    for (const [raw, isValid] of [
      ["961.0", true],
      ["961", true],
      ["961.00", true],
      ["961.5", false],
      ["0", false],
      ["-1", false],
      ["961;echo unsafe", false],
    ]) {
      const output = path.join(directory, "output");
      const capture = path.join(directory, "capture");
      fs.writeFileSync(output, "");
      fs.writeFileSync(capture, "");
      const result = spawnSync("bash", ["-e", "-c", validate.run], {
        cwd: directory,
        encoding: "utf8",
        env: {
          ...process.env,
          PR_NUMBER: raw,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: "404TradeOS-LLC/TradeOS",
          GH_CAPTURE: capture,
          PATH: fakeBin + ":" + process.env.PATH,
        },
      });
      const calls = fs.readFileSync(capture, "utf8").trim().split("\n").filter(Boolean);
      if (isValid) {
        assert.equal(result.status, 0, raw + ": " + result.stderr);
        assert.equal(fs.readFileSync(output, "utf8").trim(), "pr_number=961", raw);
        assert.deepEqual(calls, ["961", "961", "961"], raw);
      } else {
        assert.notEqual(result.status, 0, raw + " must be rejected");
        assert.deepEqual(calls, [], raw + " must be rejected before contacting GitHub");
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("drift-detector cancellation cannot silently drop a deployment target", () => {
  const drift = read(".github/workflows/preview-database-url-drift.yml");

  // The detector's concurrency group cancels stale runs: a newer
  // deployment's check supersedes an older one's.
  assert.match(drift, /group: preview-database-url-drift\n\s+# [\s\S]*?cancel-in-progress: true/);

  // A replacement run must still cover the cancelled run's targets. The
  // cancelled deployment is recent, so it is among the latest READY
  // previews — but only if the listing runs on deployment_status events
  // too, not just on schedule/dispatch. Excluding deployment_status here
  // let a frontend event cancel an API drift investigation and replace it
  // with a staging-only check (Codex P2 on PR #1143).
  assert.match(drift, /api\.vercel\.com\/v6\/deployments\?projectId=\$API_PROJECT_ID&state=READY&target=preview&limit=5/);
  assert.doesNotMatch(drift, /EVENT_NAME.*!=.*deployment_status/);

  // The just-succeeded deployment is still named explicitly as a target
  // in addition to the listing, so it is covered even before it appears
  // in the READY list.
  assert.match(drift, /if \[ "\$EVENT_NAME" = "deployment_status" \] && \[ "\$DEPLOYMENT_STATE" = "success" \]/);
});

test("the required app build has compiler heap headroom and retains its dependency audit", async () => {
  const { default: yaml } = await import("js-yaml");
  const workflow = yaml.load(read(".github/workflows/verify-repository.yml"));
  const appBuild = workflow.jobs["app-build"];
  const audit = appBuild.steps.findIndex(({ run }) => run === "npm audit --omit=dev --audit-level=high");
  const compile = appBuild.steps.findIndex(({ run }) => run === "npm run build");

  assert.ok(audit >= 0 && audit < compile);
  assert.equal(appBuild.steps[compile].env?.NODE_OPTIONS, "--max-old-space-size=4096");
  assert.equal(appBuild.env?.NODE_OPTIONS, undefined);
  const detection = workflow.jobs.changes.steps.find(({ id }) => id === "scope").run;
  assert.match(detection, /node scripts\/ci-scope\.mjs/);
});
