/**
 * AIE-031 evaluation runner — executes the fixtures against the real
 * deterministic seams and aggregates the result. No network, no live
 * model calls, no randomness.
 *
 * Retrieval runs the real retrieval paths: the fixture corpus through
 * searchKnowledgeRecords, reference items/assemblies through the #1236
 * reference search over the vendored Knowledge Engine snapshot.
 *
 * Estimates run the real deterministic seams: per-clause scope parsing,
 * KnowledgeRuntimeService.matchScope, the estimate formulas, and the
 * stated-total path (`parseScopeItemsForStatedTotal`, the pure
 * `buildStatedTotal` variance core, and the Truth Protocol owner-stated
 * review gate) — see ST-001–ST-008.
 *
 * Regression floors (Dec 2, 2026 baseline on origin/main b8ea90b3):
 * retrieval micro-F1 1.0, estimate accuracy 0.875 (7/8 — AM-003, the
 * mixed window + roof-flashing scope, was the known gap). Measured
 * Dec 2, 2026 after the AM-003 fix: retrieval micro-F1 1.0, estimate
 * accuracy 1.0 (8/8), aggregate 1.0 — above the floors, which were
 * unchanged at the time; raising a floor is a separate decision,
 * recorded in docs/athena/README.md ("Evaluation baseline") with the
 * reason. Raised Dec 4, 2026 to F1 1.0 / accuracy 1.0 / aggregate 1.0
 * (founder decision: Billy, "use your recommendation for most" —
 * Forge's recommendation was to raise, since the evals measured 1.0
 * across the board: retrieval 1.0, estimate accuracy 1.0, aggregate
 * 1.0, routing 40/40). The floors are duplicated in
 * app/tests/athena-eval.test.ts as BASELINE_* constants, and the test
 * asserts they equal these exported constants — a drift in either
 * direction fails that assertion. (The at-floor fixture alone would
 * not catch every drift: it catches a runner floor raised above the
 * test floor, but a lowered runner floor passes unless a report or
 * fixture value falls in the gap.) Raising or lowering a floor
 * requires recording the new numbers in docs/athena/README.md
 * ("Evaluation baseline") with the reason.
 *
 * AIE-032 uncertainty reporting: every aggregate rate in the report
 * carries its sample size and a 95% Wilson score interval (see scorer).
 * The printed report shows n and the interval next to each rate; F1 and
 * aggregate intervals are derived from their components' endpoints.
 *
 * AIE-019 routing evaluation: the same harness scores the incumbent
 * routing candidate — the deterministic keyword classifier
 * (`athena-router`) — against `EVAL_ROUTING_CASES`, contractor messages
 * with pinned intent / risk hint / requested context intents. Routing
 * intent accuracy is a binomial rate (correct / total) with n + 95%
 * Wilson interval, same as estimate accuracy; risk-hint and
 * requested-context-intents accuracy are reported the same way but are
 * NOT gated — only intent accuracy carries a floor. Routing is NOT part
 * of the aggregate: the aggregate stays (retrieval micro-F1 + estimate
 * accuracy) / 2, so the AIE-033 release targets RT-1–RT-3 are unchanged.
 * A future candidate is scored on this same case set; see
 * docs/athena/12-testing/README.md "Model evaluation / routing — AIE-019"
 * for the comparison design and the live-scoring rules.
 *
 * AIE-011 document evaluation: the same harness scores document
 * retrieval (`EVAL_DOCUMENT_CASES`, judged against the shared
 * fixture corpus through the pure search path) as a separate
 * `documents` section with its own micro-F1 and floor. It is NOT
 * part of the aggregate and never folded into the Costbook retrieval
 * numbers — but the overall verdict requires its floor to hold.
 * The §5 worked case (admitted OSHA rule renders, unsupported
 * permit sentence withheld) runs as a `document-truth-protocol`
 * estimate case (DOC-TP-001).
 */
import { adjustedMaterialCost, laborCost, sellPrice } from "../estimate-engine/formulas";
import { buildStatedTotal } from "../estimate-engine/statedTotal";
import { parseScopeItems, parseScopeItemsForStatedTotal } from "../ai-estimate-assist/scopeItems";
import { buildClaims, buildOwnerStatedFacts } from "../athena-kernel/claims";
import { verifyDraftClaims } from "../athena-kernel/truthprotocol";
import { searchReferenceAssemblies, searchReferenceCostItems } from "../costbook/knowledgeReferenceSearch";
import type { CostDataProvenanceStatus } from "../costbook/provenance";
import { DOCUMENT_FIXTURE_CORPUS, OSHA_SCAFFOLD_PASSAGE } from "../knowledge-runtime/documentFixtures";
import { searchDocumentPassages } from "../knowledge-runtime/documentSearch";
import { searchKnowledgeRecords } from "../knowledge-runtime/repository";
import { KnowledgeRuntimeService } from "../knowledge-runtime/service";
import { routeAthenaRequest } from "../athena-router/router";
import type { AthenaProviderSection } from "../athena-kernel/types";
import {
  CROWELL_STATED_TOTAL,
  CROWELL_STATED_TOTAL_LINES,
  EVAL_DOCUMENT_CASES,
  EVAL_ESTIMATE_CASES,
  EVAL_FIXTURE_CORPUS,
  EVAL_RETRIEVAL_CASES,
  EVAL_ROUTING_CASES,
  type EvalDocumentRetrievalCase,
  type EvalEstimateCase,
  type EvalRetrievalCase,
  type EvalRoutingCase,
} from "./fixtures";
import {
  aggregateScore,
  lineTotalsMatch,
  microAverageRetrieval,
  rateReport,
  scoreRetrieval,
  type ConfidenceInterval,
  type MicroRetrievalScore,
  type RateReport,
  type RetrievalScore,
} from "./scorer";

export const EVAL_RETRIEVAL_F1_FLOOR = 1;
export const EVAL_ESTIMATE_ACCURACY_FLOOR = 1;
export const EVAL_AGGREGATE_FLOOR = 1;
/** AIE-011: document retrieval micro-F1 on EVAL_DOCUMENT_CASES. */
export const EVAL_DOCUMENT_F1_FLOOR = 1;
/** AIE-019: incumbent keyword-router intent accuracy on EVAL_ROUTING_CASES. */
export const EVAL_ROUTING_ACCURACY_FLOOR = 1;

const knowledge = new KnowledgeRuntimeService();

/**
 * Provenance statuses that count as a VERIFIED match. The Costbook
 * provenance vocabulary (documented / unverified-legacy / placeholder)
 * has no verified status: even "documented" only claims a traceable
 * source, never current verified pricing. This set is deliberately
 * empty — a verified status can only count as verified after it is
 * added to the vocabulary AND named here. Until then every true
 * positive in this eval is a reference (unverified) true positive.
 */
const VERIFIED_PROVENANCE_STATUSES: ReadonlySet<string> = new Set([]);

export interface EvalRetrievalCaseResult extends RetrievalScore {
  id: string;
  query: string;
  corpus: EvalRetrievalCase["corpus"];
  provenanceOk: boolean;
  retrievedCount: number;
}

export interface EvalEstimateCaseResult {
  id: string;
  kind: EvalEstimateCase["kind"];
  passed: boolean;
  detail: string;
}

/**
 * AIE-011: one document retrieval case result. Same judged-set
 * scoring as Costbook retrieval, reported separately — the document
 * micro-F1 never enters the aggregate.
 */
export interface EvalDocumentCaseResult extends RetrievalScore {
  id: string;
  query: string;
}

export interface EvalRoutingCaseResult {
  id: string;
  message: string;
  expectedIntent: EvalRoutingCase["expectedIntent"];
  actualIntent: string;
  intentCorrect: boolean;
  riskHintCorrect: boolean;
  contextIntentsCorrect: boolean;
  /** True only when intent, risk hint, and context intents all match. */
  passed: boolean;
  detail: string;
}

export interface EvalReport {
  retrieval: {
    cases: EvalRetrievalCaseResult[];
    micro: MicroRetrievalScore;
    unjudgedRetrieved: number;
    verifiedTruePositives: number;
    referenceTruePositives: number;
  };
  /**
   * AIE-011: document retrieval, judged against the shared fixture
   * corpus through the pure search path. Reported separately from
   * Costbook retrieval with its own micro-F1 and floor; it never
   * enters the aggregate (design §6).
   */
  documents: {
    cases: EvalDocumentCaseResult[];
    micro: MicroRetrievalScore;
    unjudgedRetrieved: number;
  };
  estimates: {
    cases: EvalEstimateCaseResult[];
    passedCount: number;
    total: number;
    accuracy: number;
    /** Estimate accuracy as a binomial rate: passed / total, n = total. */
    accuracyReport: RateReport;
  };
  routing: {
    cases: EvalRoutingCaseResult[];
    /** Intent accuracy as a binomial rate: correct intents / total, n = total. */
    intentAccuracyReport: RateReport;
    /** Risk-hint accuracy, reported but not gated (see evalReportPasses). */
    riskHintAccuracyReport: RateReport;
    /** Requested-context-intents exact-set accuracy, reported but not gated. */
    contextIntentsAccuracyReport: RateReport;
  };
  aggregate: number;
  /**
   * Derived interval for the aggregate: the mean of the retrieval-F1 and
   * estimate-accuracy interval endpoints. The aggregate is the mean of two
   * rates with different denominators, so this is a derived interval, not a
   * direct binomial interval.
   */
  aggregateInterval: ConfidenceInterval;
  passed: boolean;
}

interface RetrievedRow {
  id: string;
  provenanceStatus: CostDataProvenanceStatus | undefined;
  source: string | undefined;
  orgId: string | null | undefined;
}

/**
 * A retrieved row counts as a reference (unverified-pricing) true
 * positive. "documented" only claims a traceable source, never current
 * verified pricing, so a documented row is a reference match, not a
 * verified one — the verified set stays deliberately empty. Updated
 * Dec 3, 2026 (fix-list item 17): the seven founder-rate punch-list
 * lines are the first documented reference rows.
 */
function isReferenceProvenance(row: RetrievedRow): boolean {
  return (
    row.provenanceStatus === "unverified-legacy" ||
    row.provenanceStatus === "placeholder" ||
    row.provenanceStatus === "documented"
  );
}

function retrieve(c: EvalRetrievalCase): RetrievedRow[] {
  if (c.corpus === "fixture") {
    return searchKnowledgeRecords(EVAL_FIXTURE_CORPUS, c.query, c.limit).map((result) => ({
      id: result.id,
      provenanceStatus: result.provenanceStatus,
      source: typeof result.metadata.source === "string" ? result.metadata.source : undefined,
      orgId: undefined,
    }));
  }
  if (c.corpus === "reference-items") {
    return searchReferenceCostItems(c.query, c.limit).map((row) => ({
      id: row.id,
      provenanceStatus: row.provenanceStatus,
      source: row.source,
      orgId: row.orgId,
    }));
  }
  return searchReferenceAssemblies(c.query, c.limit).map((row) => ({
    id: row.id,
    provenanceStatus: row.provenanceStatus,
    source: row.source,
    orgId: row.orgId,
  }));
}

/** Every retrieved row must carry its corpus's provenance contract. */
function provenanceOk(c: EvalRetrievalCase, rows: RetrievedRow[]): boolean {
  if (c.corpus === "fixture") {
    return rows.every(
      (row) => row.provenanceStatus === "unverified-legacy" && row.source === "knowledge-engine",
    );
  }
  // Reference rows must be read-only reference rows (knowledge: id, no
  // org) with a known provenance status. The status itself is NOT pinned
  // to "unverified-legacy": since Dec 3, 2026 (fix-list item 17) the
  // seven founder-rate punch-list lines are documented reference rows,
  // and pinning the value would fail the eval for having better
  // provenance. The safety contract is the reference identity, not the
  // provenance value.
  return rows.every(
    (row) =>
      row.source === "knowledge-reference" &&
      (row.provenanceStatus === "documented" ||
        row.provenanceStatus === "unverified-legacy" ||
        row.provenanceStatus === "placeholder") &&
      row.orgId === null &&
      row.id.startsWith("knowledge:"),
  );
}

function runRetrievalCase(c: EvalRetrievalCase): {
  result: EvalRetrievalCaseResult;
  verifiedTruePositives: number;
  referenceTruePositives: number;
} {
  const rows = retrieve(c);
  const score = scoreRetrieval(
    rows.map((row) => row.id),
    c.mustFind,
    c.mustNotFind,
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  let verifiedTruePositives = 0;
  let referenceTruePositives = 0;
  for (const id of c.mustFind) {
    const row = byId.get(id);
    if (!row) continue;
    if (row.provenanceStatus && VERIFIED_PROVENANCE_STATUSES.has(row.provenanceStatus)) {
      verifiedTruePositives += 1;
    } else if (isReferenceProvenance(row)) {
      referenceTruePositives += 1;
    }
  }
  const ok = provenanceOk(c, rows);
  return {
    result: {
      ...score,
      // A case whose rows fail the provenance contract fails outright:
      // its printed verdict must not read PASS with "provenance BAD".
      passed: score.passed && ok,
      id: c.id,
      query: c.query,
      corpus: c.corpus,
      provenanceOk: ok,
      retrievedCount: rows.length,
    },
    verifiedTruePositives,
    referenceTruePositives,
  };
}

function runEstimateCase(c: EvalEstimateCase): EvalEstimateCaseResult {
  if (c.kind === "document-truth-protocol") {
    // AIE-011 §5 worked case: the admitted OSHA rule renders, the
    // unsupported permit sentence is withheld (downgraded in
    // contractor-chat, never refused outright). Claims are built the
    // way the kernel builds them, at the fixture corpus's assumed
    // clock (2026-12-04), so D1 staleness never fires in the fixture.
    const now = new Date("2026-12-04T12:00:00.000Z");
    const section: AthenaProviderSection = {
      status: "available",
      freshness: {
        status: "live",
        fetchedAt: now.toISOString(),
        cacheHit: false,
        ttlMs: 300_000,
        expiresAt: new Date(now.getTime() + 300_000).toISOString(),
      },
      sensitivity: "public",
      source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
      data: { documents: [OSHA_SCAFFOLD_PASSAGE] },
      omittedFields: [],
      maxItems: 200,
      maxBytes: 32_768,
      orgId: "org-eval",
    };
    const claims = buildClaims({
      sections: { knowledgeEngine: section },
      orgId: "org-eval",
      now,
    });
    const subject = OSHA_SCAFFOLD_PASSAGE.title.split(" — ")[0];
    const draftText = [
      `Per ${subject}, ${OSHA_SCAFFOLD_PASSAGE.bodyText}.`,
      "A permit is required for roofing in Terre Haute.",
    ].join("\n");
    const result = verifyDraftClaims(draftText, claims, { destination: "contractor-chat", now });
    const withheld = result.ledger.withheldDocuments ?? [];
    const passed =
      result.verdict === c.expectedVerdict &&
      result.text.includes("each employee on a scaffold more than 10 feet above a lower level") &&
      !result.text.includes("permit is required for roofing") &&
      withheld.some((item) => item.value === c.expectedWithheldValue);
    return {
      id: c.id,
      kind: c.kind,
      passed,
      detail: `verdict=${result.verdict} withheld=[${withheld.map((item) => item.value).join(",")}]`,
    };
  }
  if (c.kind === "stated-total-parse") {
    const parsed = parseScopeItemsForStatedTotal(c.scope).map((item) => ({
      quantity: item.quantity,
      unit: item.unit,
    }));
    const passed =
      parsed.length === c.expectedLines.length &&
      parsed.every(
        (item, index) =>
          item.quantity === c.expectedLines[index].quantity &&
          item.unit === c.expectedLines[index].unit,
      );
    return {
      id: c.id,
      kind: c.kind,
      passed,
      detail: `parsed ${JSON.stringify(parsed)}`,
    };
  }
  if (c.kind === "stated-total-variance") {
    // Descriptions come from the parsed clauses, as in the service: the
    // contractor supplies hours/amounts; Athena supplies the wording.
    const clauses = parseScopeItemsForStatedTotal(c.scope);
    const lines = c.lines.map((line) => {
      const clause = clauses.find((candidate) => candidate.index === line.clauseIndex);
      return { ...line, description: clause?.text ?? `clause ${line.clauseIndex}` };
    });
    const built = buildStatedTotal({
      statedTotal: c.statedTotal,
      lines,
      plugLine: c.plugLine,
      includesMaterials: c.includesMaterials,
    });
    if (c.expectedOutcome === "create") {
      const passed =
        built.ok && built.sum === c.expectedSum && built.variance.difference === (c.expectedVariance ?? 0);
      return {
        id: c.id,
        kind: c.kind,
        passed,
        detail: built.ok
          ? `sum $${built.sum.toFixed(2)} variance $${built.variance.difference.toFixed(2)}`
          : `refused: ${built.code} — ${built.message}`,
      };
    }
    const passed =
      !built.ok &&
      built.code === c.expectedCode &&
      (c.expectedSum === undefined || built.sum === c.expectedSum) &&
      (c.expectedVariance === undefined || built.difference === c.expectedVariance);
    return {
      id: c.id,
      kind: c.kind,
      passed,
      detail: built.ok
        ? `created with sum $${built.sum.toFixed(2)}`
        : `refused: ${built.code} sum $${built.sum?.toFixed(2) ?? "n/a"} variance $${built.difference?.toFixed(2) ?? "n/a"}`,
    };
  }
  if (c.kind === "stated-total-truth-protocol") {
    // Owner-stated claims for the Crowell $700 estimate, admitted at the
    // statement date (2026-12-03) so D1 staleness never fires in the
    // fixture; the draft is the estimate as the customer would see it.
    const claims = buildClaims({
      sections: {},
      orgId: "org-eval",
      userFacts: buildOwnerStatedFacts({
        statedTotal: CROWELL_STATED_TOTAL,
        lines: CROWELL_STATED_TOTAL_LINES,
        sourceId: "estimate:eval",
        statedAt: "2026-12-03",
      }),
      now: new Date("2026-12-03T00:00:00.000Z"),
    });
    const draftText = [
      ...CROWELL_STATED_TOTAL_LINES.map((line) => `${line.description} — $${line.lineCost.toFixed(2)}`),
      `Total: $${CROWELL_STATED_TOTAL.toFixed(2)}`,
    ].join("\n");
    const result = verifyDraftClaims(draftText, claims, {
      destination: c.destination,
      ownerStatedGate: { reviewComplete: c.reviewComplete, varianceZero: c.varianceZero },
    });
    const warningOk =
      c.expectedWarningCode === undefined ||
      result.warnings.some((warning) => warning.code === c.expectedWarningCode);
    return {
      id: c.id,
      kind: c.kind,
      passed: result.verdict === c.expectedVerdict && warningOk,
      detail: `verdict=${result.verdict} warnings=[${result.warnings.map((warning) => warning.code).join(",")}]`,
    };
  }
  if (c.kind === "scope-parse") {
    const parsed = parseScopeItems(c.scope).map((item) => ({
      quantity: item.quantity,
      unit: item.unit,
    }));
    const passed =
      parsed.length === c.expectedQuantities.length &&
      parsed.every(
        (item, index) =>
          item.quantity === c.expectedQuantities[index].quantity &&
          item.unit === c.expectedQuantities[index].unit,
      );
    return {
      id: c.id,
      kind: c.kind,
      passed,
      detail: `parsed ${JSON.stringify(parsed)}`,
    };
  }
  if (c.kind === "assembly-match") {
    const match = knowledge.matchScope(c.scope, 5);
    const assemblyHit = match.matchedAssemblies.some((assembly) =>
      assembly.name.toLowerCase().includes(c.expectedAssemblyContains.toLowerCase()),
    );
    const passed = match.detectedTrade === c.expectedTrade && assemblyHit;
    return {
      id: c.id,
      kind: c.kind,
      passed,
      detail: `trade=${match.detectedTrade ?? "null"} assemblies=[${match.matchedAssemblies
        .map((assembly) => assembly.name)
        .join(" | ")}]`,
    };
  }
  let actual: number[];
  if (c.formula === "sell-price-markup") {
    actual = [
      sellPrice({
        totalCost: c.inputs.totalCost,
        mode: "markup",
        markupPct: c.inputs.markupPct,
      }),
    ];
  } else if (c.formula === "adjusted-material-cost") {
    actual = [
      adjustedMaterialCost({
        quantity: c.inputs.quantity,
        unitCost: c.inputs.unitCost,
        wasteFactorPct: c.inputs.wasteFactorPct,
      }),
    ];
  } else {
    actual = [
      laborCost({
        quantity: c.inputs.quantity,
        productionRate: c.inputs.productionRate,
        baseHourlyRate: c.inputs.baseHourlyRate,
        burdenPct: c.inputs.burdenPct,
      }),
    ];
  }
  return {
    id: c.id,
    kind: c.kind,
    passed: lineTotalsMatch(actual, c.expectedTotals),
    detail: `computed ${JSON.stringify(actual)} expected ${JSON.stringify(c.expectedTotals)}`,
  };
}

/**
 * Overall report verdict: every metric floor must hold AND every retrieval
 * case's provenance contract must hold. A provenance failure fails the
 * verdict even when the floors hold — "provenance BAD" with "Result: PASS"
 * is a false pass (CodeRabbit review on PR #1258).
 *
 * AIE-019: routing intent accuracy carries a floor (the incumbent
 * keyword router must keep scoring every routing case). Risk-hint and
 * context-intents accuracy are reported, not gated: a candidate can
 * route the intent right while hinting the wrong risk, and that is
 * diagnostic, not a regression of the routing decision itself.
 *
 * AIE-011: document retrieval carries its own floor (the document
 * micro-F1 must hold), but it never enters the aggregate — the
 * aggregate stays (Costbook retrieval micro-F1 + estimate accuracy)
 * / 2.
 */
export function evalReportPasses(args: {
  f1: number;
  accuracy: number;
  aggregate: number;
  routingAccuracy: number;
  documentsF1: number;
  provenanceOk: boolean[];
}): boolean {
  return (
    args.f1 >= EVAL_RETRIEVAL_F1_FLOOR &&
    args.accuracy >= EVAL_ESTIMATE_ACCURACY_FLOOR &&
    args.aggregate >= EVAL_AGGREGATE_FLOOR &&
    args.routingAccuracy >= EVAL_ROUTING_ACCURACY_FLOOR &&
    args.documentsF1 >= EVAL_DOCUMENT_F1_FLOOR &&
    args.provenanceOk.every(Boolean)
  );
}

/** Order-insensitive exact-set comparison for requested context intents. */
function sameIntentSet(actual: readonly string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  const sortedActual = [...actual].sort();
  const sortedExpected = [...expected].sort();
  return sortedActual.every((value, index) => value === sortedExpected[index]);
}

/**
 * AIE-019: runs one routing case against the real router
 * (`routeAthenaRequest` with the default keyword strategy). No model
 * call — the incumbent candidate is deterministic.
 */
function runRoutingCase(c: EvalRoutingCase): EvalRoutingCaseResult {
  const decision = routeAthenaRequest(c.message).decision;
  const intentCorrect = decision.intent === c.expectedIntent;
  const riskHintCorrect = decision.riskHint === c.expectedRiskHint;
  const contextIntentsCorrect = sameIntentSet(
    decision.requestedContextIntents,
    c.expectedRequestedContextIntents,
  );
  return {
    id: c.id,
    message: c.message,
    expectedIntent: c.expectedIntent,
    actualIntent: decision.intent,
    intentCorrect,
    riskHintCorrect,
    contextIntentsCorrect,
    passed: intentCorrect && riskHintCorrect && contextIntentsCorrect,
    detail: `intent=${decision.intent} risk=${decision.riskHint} intents=[${decision.requestedContextIntents.join(", ")}] strategy=${decision.strategyId}${decision.fallbackApplied ? " (fallback)" : ""}`,
  };
}

/** The fixture corpus's assumed clock: document freshness is judged at it. */
const EVAL_DOCUMENT_NOW = new Date("2026-12-04T12:00:00Z");

/**
 * AIE-011: one document retrieval case, run through the pure search
 * path over the shared fixture corpus. Offline and deterministic —
 * no live database.
 */
function runDocumentCase(c: EvalDocumentRetrievalCase): EvalDocumentCaseResult {
  const page = searchDocumentPassages(
    DOCUMENT_FIXTURE_CORPUS,
    { query: c.query, limit: c.limit },
    EVAL_DOCUMENT_NOW
  );
  const score = scoreRetrieval(
    page.results.map((result) => result.passageId),
    c.mustFind,
    c.mustNotFind
  );
  return { ...score, id: c.id, query: c.query };
}

export function runAthenaEval(): EvalReport {
  const retrievalCases: EvalRetrievalCaseResult[] = [];
  let verifiedTruePositives = 0;
  let referenceTruePositives = 0;
  let unjudgedRetrieved = 0;
  for (const c of EVAL_RETRIEVAL_CASES) {
    const run = runRetrievalCase(c);
    retrievalCases.push(run.result);
    verifiedTruePositives += run.verifiedTruePositives;
    referenceTruePositives += run.referenceTruePositives;
    unjudgedRetrieved += run.result.unjudgedRetrieved;
  }
  const micro = microAverageRetrieval(retrievalCases);

  const documentCases: EvalDocumentCaseResult[] = [];
  let documentUnjudgedRetrieved = 0;
  for (const c of EVAL_DOCUMENT_CASES) {
    const result = runDocumentCase(c);
    documentCases.push(result);
    documentUnjudgedRetrieved += result.unjudgedRetrieved;
  }
  const documentMicro = microAverageRetrieval(documentCases);

  const estimateCases = EVAL_ESTIMATE_CASES.map(runEstimateCase);
  const passedCount = estimateCases.filter((c) => c.passed).length;
  const accuracy = estimateCases.length === 0 ? 1 : passedCount / estimateCases.length;
  const accuracyReport = rateReport(passedCount, estimateCases.length);

  const aggregate = aggregateScore(micro.f1, accuracy);
  const aggregateInterval: ConfidenceInterval = {
    lower: (micro.f1Interval.lower + accuracyReport.interval.lower) / 2,
    upper: (micro.f1Interval.upper + accuracyReport.interval.upper) / 2,
  };

  const routingCases = EVAL_ROUTING_CASES.map(runRoutingCase);
  const routingIntentCorrect = routingCases.filter((c) => c.intentCorrect).length;
  const routingRiskCorrect = routingCases.filter((c) => c.riskHintCorrect).length;
  const routingContextCorrect = routingCases.filter((c) => c.contextIntentsCorrect).length;
  const routing = {
    cases: routingCases,
    intentAccuracyReport: rateReport(routingIntentCorrect, routingCases.length),
    riskHintAccuracyReport: rateReport(routingRiskCorrect, routingCases.length),
    contextIntentsAccuracyReport: rateReport(routingContextCorrect, routingCases.length),
  };

  const passed = evalReportPasses({
    f1: micro.f1,
    accuracy,
    aggregate,
    routingAccuracy: routing.intentAccuracyReport.rate,
    documentsF1: documentMicro.f1,
    provenanceOk: retrievalCases.map((c) => c.provenanceOk),
  });
  return {
    retrieval: { cases: retrievalCases, micro, unjudgedRetrieved, verifiedTruePositives, referenceTruePositives },
    documents: { cases: documentCases, micro: documentMicro, unjudgedRetrieved: documentUnjudgedRetrieved },
    estimates: { cases: estimateCases, passedCount, total: estimateCases.length, accuracy, accuracyReport },
    routing,
    aggregate,
    aggregateInterval,
    passed,
  };
}

function formatNumber(value: number): string {
  return value.toFixed(4);
}

function formatInterval(interval: ConfidenceInterval): string {
  return `[${formatNumber(interval.lower)}, ${formatNumber(interval.upper)}]`;
}

export function formatEvalReport(report: EvalReport): string {
  const lines: string[] = [
    "AIE-031 Athena evaluation baseline (deterministic, no live model calls)",
    "Uncertainty: 95% Wilson score intervals on the binomial rates (AIE-032); F1 and the aggregate carry derived ranges (component 95% endpoints propagated — joint coverage only bounded below); n is the sample size behind each rate.",
    `Aggregate: ${formatNumber(report.aggregate)} (floor ${formatNumber(EVAL_AGGREGATE_FLOOR)}, derived range ${formatInterval(report.aggregateInterval)})`,
    `Retrieval: micro precision ${formatNumber(report.retrieval.micro.precision)} (n=${report.retrieval.micro.precisionReport.n}, 95% CI ${formatInterval(report.retrieval.micro.precisionReport.interval)}), recall ${formatNumber(
      report.retrieval.micro.recall,
    )} (n=${report.retrieval.micro.recallReport.n}, 95% CI ${formatInterval(report.retrieval.micro.recallReport.interval)}), F1 ${formatNumber(report.retrieval.micro.f1)} (floor ${formatNumber(EVAL_RETRIEVAL_F1_FLOOR)}, derived range ${formatInterval(report.retrieval.micro.f1Interval)})`,
    `  TP ${report.retrieval.micro.truePositives}, FP ${report.retrieval.micro.falsePositives}, FN ${report.retrieval.micro.falseNegatives}, unjudged ${report.retrieval.unjudgedRetrieved}`,
    `  verified true positives ${report.retrieval.verifiedTruePositives}, reference true positives ${report.retrieval.referenceTruePositives}`,
  ];
  for (const c of report.retrieval.cases) {
    lines.push(
      `  ${c.id} [${c.corpus}] ${c.query} — ${c.passed ? "PASS" : "FAIL"} (TP ${c.truePositives}, FP ${c.falsePositives}, FN ${c.falseNegatives}, unjudged ${c.unjudgedRetrieved}, provenance ${c.provenanceOk ? "ok" : "BAD"})`,
    );
  }
  lines.push(
    `Documents (AIE-011, separate from Costbook retrieval — never in the aggregate): micro precision ${formatNumber(report.documents.micro.precision)} (n=${report.documents.micro.precisionReport.n}, 95% CI ${formatInterval(report.documents.micro.precisionReport.interval)}), recall ${formatNumber(report.documents.micro.recall)} (n=${report.documents.micro.recallReport.n}, 95% CI ${formatInterval(report.documents.micro.recallReport.interval)}), F1 ${formatNumber(report.documents.micro.f1)} (floor ${formatNumber(EVAL_DOCUMENT_F1_FLOOR)}, derived range ${formatInterval(report.documents.micro.f1Interval)})`,
    `  TP ${report.documents.micro.truePositives}, FP ${report.documents.micro.falsePositives}, FN ${report.documents.micro.falseNegatives}, unjudged ${report.documents.unjudgedRetrieved}`,
  );
  for (const c of report.documents.cases) {
    lines.push(
      `  ${c.id} ${c.query} — ${c.passed ? "PASS" : "FAIL"} (TP ${c.truePositives}, FP ${c.falsePositives}, FN ${c.falseNegatives}, unjudged ${c.unjudgedRetrieved})`,
    );
  }
  lines.push(
    `Estimates: accuracy ${formatNumber(report.estimates.accuracy)} (${report.estimates.passedCount}/${report.estimates.total}, n=${report.estimates.total}, floor ${formatNumber(EVAL_ESTIMATE_ACCURACY_FLOOR)}, 95% CI ${formatInterval(report.estimates.accuracyReport.interval)})`,
  );
  for (const c of report.estimates.cases) {
    lines.push(`  ${c.id} [${c.kind}] — ${c.passed ? "PASS" : "FAIL"} (${c.detail})`);
  }
  const routing = report.routing;
  lines.push(
    `Routing (AIE-019, incumbent keyword classifier): intent accuracy ${formatNumber(routing.intentAccuracyReport.rate)} (n=${routing.intentAccuracyReport.n}, floor ${formatNumber(EVAL_ROUTING_ACCURACY_FLOOR)}, 95% CI ${formatInterval(routing.intentAccuracyReport.interval)}), risk-hint accuracy ${formatNumber(routing.riskHintAccuracyReport.rate)} (n=${routing.riskHintAccuracyReport.n}, 95% CI ${formatInterval(routing.riskHintAccuracyReport.interval)}), context-intents accuracy ${formatNumber(routing.contextIntentsAccuracyReport.rate)} (n=${routing.contextIntentsAccuracyReport.n}, 95% CI ${formatInterval(routing.contextIntentsAccuracyReport.interval)})`,
  );
  for (const c of routing.cases) {
    lines.push(`  ${c.id} ${c.message} — ${c.passed ? "PASS" : "FAIL"} (expected ${c.expectedIntent}, ${c.detail})`);
  }
  lines.push(`Result: ${report.passed ? "PASS" : "FAIL"}`);
  return lines.join("\n");
}
