import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { minimatch } from "minimatch";
import yaml from "js-yaml";

export const EXIT_CODES = {
  OK: 0,
  MISSING_DOCS: 1,
  CONFIG_ERROR: 2,
  GIT_ERROR: 3,
};

export function parseArgs(argv) {
  const args = { help: false, base: null };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--help" || value === "-h") {
      args.help = true;
      continue;
    }
    if (value === "--base") {
      args.base = argv[index + 1] ?? null;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

export function helpText() {
  return [
    "TradeOS docs consistency checker",
    "",
    "Usage:",
    "  npm run docs:check -- [--base <git-ref>]",
    "",
    "Options:",
    "  --base <git-ref>   Override the base ref used for diff detection.",
    "  --help             Show this help output.",
    "",
    "Exit codes:",
    `  ${EXIT_CODES.OK}  pass`,
    `  ${EXIT_CODES.MISSING_DOCS}  required documentation files are missing from the diff`,
    `  ${EXIT_CODES.CONFIG_ERROR}  invalid configuration or invalid command usage`,
    `  ${EXIT_CODES.GIT_ERROR}  git base resolution or diff execution failed`,
  ].join("\n");
}

export function loadOwnershipConfig(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = yaml.load(raw);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("DOC_OWNERSHIP config must be a YAML object");
  }
  const rules = validateEntries(parsed.rules, "rules", "requires");
  const exemptions = validateEntries(parsed.exemptions ?? [], "exemptions", "reason");
  const versionOnlyExemptions = validateEntries(parsed.versionOnlyExemptions ?? [], "versionOnlyExemptions", "reason");
  return { rules, exemptions, versionOnlyExemptions };
}

function validateEntries(entries, fieldName, secondaryKey) {
  if (!Array.isArray(entries)) {
    throw new Error(`DOC_OWNERSHIP ${fieldName} must be an array`);
  }
  return entries.map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`DOC_OWNERSHIP ${fieldName}[${index}] must be an object`);
    }
    if (!Array.isArray(entry.paths) || entry.paths.length === 0 || entry.paths.some((item) => typeof item !== "string")) {
      throw new Error(`DOC_OWNERSHIP ${fieldName}[${index}].paths must be a non-empty string array`);
    }
    if (secondaryKey === "requires") {
      if (!Array.isArray(entry.requires) || entry.requires.length === 0 || entry.requires.some((item) => typeof item !== "string")) {
        throw new Error(`DOC_OWNERSHIP ${fieldName}[${index}].requires must be a non-empty string array`);
      }
    } else if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
      throw new Error(`DOC_OWNERSHIP ${fieldName}[${index}].reason must be a non-empty string`);
    }
    return entry;
  });
}

export function resolveBaseRef({ argsBase = null, env = process.env, git = defaultGit }) {
  const explicit = argsBase || env.DOCS_CHECK_BASE || (env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : null);
  if (explicit) return explicit;
  try {
    git(["rev-parse", "--verify", "origin/main"]);
    return "origin/main";
  } catch {
    return "main";
  }
}

export function getChangedFiles(baseRef, git = defaultGit) {
  try {
    const committed = collectPathsFromNameStatus(splitOutput(git(["diff", "--name-status", "-M", `${baseRef}...HEAD`])));
    const staged = collectPathsFromNameStatus(splitOutput(git(["diff", "--name-status", "-M", "--cached"])));
    const unstaged = collectPathsFromNameStatus(splitOutput(git(["diff", "--name-status", "-M"])));
    const untracked = splitOutput(git(["ls-files", "--others", "--exclude-standard"]));
    return [...new Set([...committed, ...staged, ...unstaged, ...untracked])].sort();
  } catch (error) {
    throw new Error(`Unable to compute changed files against ${baseRef}: ${error.message}`);
  }
}

const USES_VERSION_PATTERN = /^\s*(?:-\s+)?uses:\s*(\S+)@([^\s#]+)\s*$/;
const VERSION_PATTERN = /^v?\d+(\.\d+)*$/;

// A unified diff is version-only when every added and removed line is a
// `uses:` version-pin change for the same action with a different version.
// Detection keys on diff content, not on the PR author, so it behaves the
// same locally and in CI: a Dependabot PR that also changes behavior is not
// exempt, and a human version-only bump is. SHA-pinned actions, branch pins,
// new or deleted files, and any non-`uses:` line are never version-only, so
// those changes still require the owning docs (fail-safe direction).
export function isVersionOnlyDiff(diffText) {
  if (typeof diffText !== "string" || diffText.trim() === "") {
    return false;
  }
  const removed = [];
  const added = [];
  for (const rawLine of diffText.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (
      line === "" ||
      line.startsWith(" ") ||
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("@@ ") ||
      line.startsWith("\\")
    ) {
      continue;
    }
    if (line.startsWith("-")) {
      removed.push(line.slice(1));
      continue;
    }
    if (line.startsWith("+")) {
      added.push(line.slice(1));
      continue;
    }
    return false;
  }
  if (removed.length === 0 || removed.length !== added.length) {
    return false;
  }
  const parseUses = (text) => {
    const match = USES_VERSION_PATTERN.exec(text);
    if (!match) {
      return null;
    }
    const [, action, version] = match;
    if (!VERSION_PATTERN.test(version)) {
      return null;
    }
    return { action, version };
  };
  const removedUses = removed.map(parseUses);
  const addedUses = added.map(parseUses);
  if (removedUses.some((entry) => entry === null) || addedUses.some((entry) => entry === null)) {
    return false;
  }
  // Compare replacements at their original locations: the removed and added
  // `uses:` lines appear in file order, so pairing by index keeps each
  // replacement inside its original step. Sorting by action name would let
  // two swapped actions (checkout <-> setup-node) pass as version-only while
  // changing execution order and each step's inputs.
  return removedUses.every((entry, index) => entry.action === addedUses[index].action && entry.version !== addedUses[index].version);
}

// Unified diff (zero context lines) for one file across committed, staged,
// and unstaged changes against the base ref. A file with no diff in any of
// those sources yields an empty string, which is never version-only.
export function getFileDiff(baseRef, filePath, git = defaultGit) {
  const parts = [];
  for (const args of [
    ["diff", "--unified=0", `${baseRef}...HEAD`, "--", filePath],
    ["diff", "--unified=0", "--cached", "--", filePath],
    ["diff", "--unified=0", "--", filePath],
  ]) {
    try {
      const output = git(args);
      if (output) {
        parts.push(output);
      }
    } catch {
      // The file may not exist in one of the compared trees; ignore.
    }
  }
  return parts.join("\n");
}

// Diffs for the changed files that could qualify for a version-only
// exemption. Files outside every versionOnlyExemptions path are not read,
// and a file with no diff available is never version-only exempt.
export function getVersionOnlyCandidateDiffs({ baseRef, changedFiles, config, git = defaultGit }) {
  const candidates = changedFiles.filter((file) =>
    (config.versionOnlyExemptions ?? []).some((entry) => entry.paths.some((pattern) => pathMatches(file, pattern))),
  );
  const fileDiffs = {};
  for (const file of candidates) {
    fileDiffs[file] = getFileDiff(baseRef, file, git);
  }
  return fileDiffs;
}

export function evaluateOwnership({ changedFiles, config, fileDiffs = {} }) {
  const changedSet = new Set(changedFiles);
  const docChanges = changedFiles.filter((file) => file.startsWith("docs/"));
  const exemptionMatches = collectMatches(changedFiles, config.exemptions);
  const exemptedFiles = new Set(
    changedFiles.filter((file) => config.exemptions.some((entry) => entry.paths.some((pattern) => pathMatches(file, pattern)))),
  );
  // Version-only exemption (Dec 7, 2026 founder decision, option (a)): a file
  // covered by a versionOnlyExemptions path is exempt only when its diff is
  // version-only. The same every-triggering-file invariant applies: a rule is
  // suppressed only when every file that triggers it is path-exempt or
  // version-only exempt, so a version bump bundled with a behavior change
  // still requires the owning docs.
  const versionOnlyExemptedFiles = new Set(
    changedFiles.filter(
      (file) =>
        (config.versionOnlyExemptions ?? []).some((entry) => entry.paths.some((pattern) => pathMatches(file, pattern))) &&
        isVersionOnlyDiff(fileDiffs[file] ?? ""),
    ),
  );
  const matchingRules = collectMatches(changedFiles, config.rules);
  // An exemption suppresses a rule only when EVERY changed file that triggers
  // the rule is covered by an exemption path or is version-only exempt. A rule
  // still fires when any triggering file is not exempt, so exemptions can
  // never silently waive a requirement for a change that also touches
  // non-exempt paths.
  const suppressedRules = [];
  const requiredDocs = new Set();
  for (const rule of matchingRules) {
    const triggerFiles = changedFiles.filter((file) => rule.paths.some((pattern) => pathMatches(file, pattern)));
    if (triggerFiles.length > 0 && triggerFiles.every((file) => exemptedFiles.has(file) || versionOnlyExemptedFiles.has(file))) {
      suppressedRules.push(rule);
      continue;
    }
    for (const doc of rule.requires) {
      requiredDocs.add(doc);
    }
  }
  const missingDocs = [...requiredDocs].filter((doc) => !changedSet.has(doc)).sort();
  return {
    changedFiles,
    docChanges,
    matchingRules,
    exemptionMatches,
    suppressedRules,
    versionOnlyExemptedFiles: [...versionOnlyExemptedFiles].sort(),
    requiredDocs: [...requiredDocs].sort(),
    missingDocs,
  };
}

function collectMatches(changedFiles, entries) {
  return entries.filter((entry) => changedFiles.some((file) => entry.paths.some((pattern) => pathMatches(file, pattern))));
}

export function pathMatches(filePath, pattern) {
  return filePath === pattern || minimatch(filePath, pattern, { dot: true, nocase: false });
}

export function formatReport({ baseRef, result }) {
  const lines = [];
  lines.push(`Base ref: ${baseRef}`);
  lines.push(`Changed files: ${result.changedFiles.length}`);
  if (result.changedFiles.length > 0) {
    lines.push(...result.changedFiles.map((file) => `  - ${file}`));
  }
  if (result.matchingRules.length === 0) {
    lines.push("Matched ownership rules: none");
  } else {
    lines.push("Matched ownership rules:");
    for (const rule of result.matchingRules) {
      const label = rule.explanation ? `${rule.paths.join(", ")} (${rule.explanation})` : rule.paths.join(", ");
      lines.push(`  - ${label}`);
    }
  }
  if (result.exemptionMatches.length > 0) {
    lines.push("Matched exemptions:");
    for (const exemption of result.exemptionMatches) {
      lines.push(`  - ${exemption.paths.join(", ")} (${exemption.reason})`);
    }
  }
  if (result.suppressedRules.length > 0) {
    lines.push("Suppressed ownership rules (every triggering file exempt):");
    for (const rule of result.suppressedRules) {
      lines.push(`  - ${rule.paths.join(", ")}`);
    }
  }
  if (result.versionOnlyExemptedFiles && result.versionOnlyExemptedFiles.length > 0) {
    lines.push("Version-only changes (exempt from owning docs; every changed line is a uses: version pin):");
    lines.push(...result.versionOnlyExemptedFiles.map((file) => `  - ${file}`));
  }
  if (result.requiredDocs.length === 0) {
    lines.push("Required documentation files: none");
  } else {
    lines.push("Required documentation files:");
    lines.push(...result.requiredDocs.map((doc) => `  - ${doc}`));
  }
  if (result.missingDocs.length === 0) {
    lines.push("Result: PASS");
  } else {
    lines.push("Missing documentation updates:");
    lines.push(...result.missingDocs.map((doc) => `  - ${doc}`));
    lines.push("Result: FAIL");
  }
  return lines.join("\n");
}

function defaultGit(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function splitOutput(output) {
  return output.split("\n").map((line) => line.trim()).filter(Boolean);
}

function collectPathsFromNameStatus(lines) {
  const paths = [];
  for (const line of lines) {
    const parts = line.split("\t").filter(Boolean);
    if (parts.length < 2) {
      throw new Error(`Malformed git diff --name-status line: ${line}`);
    }
    const status = parts[0];
    if (status.startsWith("R") || status.startsWith("C")) {
      if (parts.length < 3 || !parts[1] || !parts[2]) {
        throw new Error(`Malformed rename/copy git diff --name-status line: ${line}`);
      }
      paths.push(parts[1]);
      paths.push(parts[2]);
      continue;
    }
    if (!parts[1]) {
      throw new Error(`Malformed git diff --name-status line: ${line}`);
    }
    paths.push(parts[1]);
  }
  return paths;
}

export function ensureConfigExists(configPath) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing required config: ${configPath}`);
  }
}

export function repoPath(...parts) {
  return path.join(process.cwd(), ...parts);
}
