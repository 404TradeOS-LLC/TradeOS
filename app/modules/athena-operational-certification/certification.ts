/**
 * S087 — Athena operational action certification (dark).
 *
 * The per-tool, per-risk-class certification matrix for approved Athena
 * actions across office, dispatch, and field workflows. Certification is
 * evidence, not assertion: a tool is certified only when every check its
 * risk class requires has a passing evidence record with a reference.
 * Missing, failed, or unreferenced evidence leaves the tool uncertified
 * with the exact checks named. A high-risk mutating tool with no
 * compensation/rollback path is uncertifiable by construction.
 *
 * This module certifies nothing by itself and registers no tool: it
 * evaluates caller-supplied descriptors (from the existing tool
 * registry) against caller-supplied evidence (from staging proofs).
 * Dark behind its own flag, fenced out of production; enablement of any
 * tool remains its own decision after certification passes.
 */

type Env = Record<string, string | undefined>;
export const isOperationalActionCertificationEnabled = (env: Env = process.env) =>
  env.ATHENA_OPERATIONAL_ACTION_CERTIFICATION_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

export const operationalWorkflowCategories = ["office", "dispatch", "field"] as const;
export type OperationalWorkflowCategory = (typeof operationalWorkflowCategories)[number];

export const operationalCertificationChecks = [
  "read_context",
  "recommendation",
  "approval",
  "execution",
  "event_audit",
  "refresh",
  "retry",
  "denial",
  "rollback",
] as const;
export type OperationalCertificationCheck = (typeof operationalCertificationChecks)[number];

export interface OperationalToolDescriptor {
  toolId: string;
  category: OperationalWorkflowCategory;
  risk: "low" | "medium" | "high";
  mutating: boolean;
  /** Whether the tool declares a compensation/rollback path. */
  hasCompensation: boolean;
}

export interface OperationalCertificationEvidence {
  toolId: string;
  check: OperationalCertificationCheck;
  result: "pass" | "fail";
  /** Retained proof reference (run, report, or record id); required to pass. */
  evidenceRef?: string;
  recordedAt?: string;
}

export interface OperationalToolCertification {
  toolId: string;
  category: OperationalWorkflowCategory;
  risk: OperationalToolDescriptor["risk"];
  requiredChecks: OperationalCertificationCheck[];
  passedChecks: OperationalCertificationCheck[];
  /** Required checks with no passing, referenced evidence. */
  missingChecks: OperationalCertificationCheck[];
  failedChecks: OperationalCertificationCheck[];
  certified: boolean;
  /** Structural reasons certification is impossible, if any. */
  blockers: string[];
}

export interface OperationalCertificationReport {
  enabled: boolean;
  /** True only when enabled and every evaluated tool is certified. */
  allCertified: boolean;
  counts: { total: number; certified: number; uncertified: number };
  tools: OperationalToolCertification[];
}

/**
 * Checks a tool must pass, by risk class. Read-only low-risk tools still
 * prove context, recommendation, denial, and refresh; anything mutating
 * additionally proves approval, execution, event/audit, retry, and
 * rollback. Medium/high read-only tools prove denial and audit too.
 */
export function requiredChecksFor(
  tool: OperationalToolDescriptor,
): OperationalCertificationCheck[] {
  const checks = new Set<OperationalCertificationCheck>([
    "read_context",
    "recommendation",
    "denial",
    "refresh",
  ]);
  if (tool.mutating || tool.risk !== "low") {
    checks.add("execution");
    checks.add("event_audit");
  }
  if (tool.mutating) {
    checks.add("approval");
    checks.add("retry");
    checks.add("rollback");
  }
  return operationalCertificationChecks.filter((check) => checks.has(check));
}

export function evaluateOperationalCertification(
  tools: readonly OperationalToolDescriptor[],
  evidence: readonly OperationalCertificationEvidence[],
  options: { env?: Env } = {},
): OperationalCertificationReport {
  const enabled = isOperationalActionCertificationEnabled(options.env ?? process.env);

  const evaluated = tools.map((tool): OperationalToolCertification => {
    const requiredChecks = requiredChecksFor(tool);
    const blockers: string[] = [];
    if (!tool.toolId?.trim()) blockers.push("toolId is required");
    if (!operationalWorkflowCategories.includes(tool.category)) {
      blockers.push(`category must be one of ${operationalWorkflowCategories.join(", ")}`);
    }
    if (tool.mutating && tool.risk === "high" && !tool.hasCompensation) {
      blockers.push("high-risk mutating tool without a compensation/rollback path is uncertifiable");
    }
    if (tool.mutating && !tool.hasCompensation && tool.risk !== "high") {
      blockers.push("mutating tool without a compensation/rollback path cannot pass rollback");
    }

    const passed = new Set<OperationalCertificationCheck>();
    const failed = new Set<OperationalCertificationCheck>();
    for (const record of evidence) {
      if (record.toolId !== tool.toolId) continue;
      if (record.result === "fail") failed.add(record.check);
      // A pass without a retained evidence reference is an assertion,
      // not evidence, and never counts.
      else if (record.evidenceRef?.trim() && record.recordedAt?.trim()) passed.add(record.check);
    }
    // A recorded failure outweighs a pass for the same check until the
    // failure itself is superseded by new evidence in a later report.
    for (const check of failed) passed.delete(check);

    const passedChecks = requiredChecks.filter((check) => passed.has(check));
    const missingChecks = requiredChecks.filter((check) => !passed.has(check) && !failed.has(check));
    const failedChecks = requiredChecks.filter((check) => failed.has(check));
    return {
      toolId: tool.toolId,
      category: tool.category,
      risk: tool.risk,
      requiredChecks,
      passedChecks,
      missingChecks,
      failedChecks,
      certified:
        enabled &&
        blockers.length === 0 &&
        missingChecks.length === 0 &&
        failedChecks.length === 0,
      blockers,
    };
  });

  const certified = evaluated.filter((tool) => tool.certified).length;
  return {
    enabled,
    allCertified: enabled && evaluated.length > 0 && certified === evaluated.length,
    counts: { total: evaluated.length, certified, uncertified: evaluated.length - certified },
    tools: evaluated,
  };
}
