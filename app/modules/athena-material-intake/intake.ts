import {
  resolveMaterialIntakeExtractor,
  type FetchLike,
  type SpendCapCheck,
} from "./extraction";
import { buildDraftMaterialList } from "./service";
import type {
  DraftMaterialList,
  MaterialIntakeExtraction,
  MaterialIntakeInput,
  MaterialIntakeSource,
} from "./types";

/**
 * Material-intake route orchestration: extraction input in, review-only
 * draft out. The controller owns HTTP/auth; this module owns the order
 * of operations and the spend-ledger write so both are testable without
 * Express or a database.
 *
 * Spend posture: the caller wires checkSpendCap to getDailySpendStatus
 * (fail-closed in resolveMaterialIntakeExtractor — no seam, no live
 * call). After a live call, usage is persisted through recordUsage to
 * the same generation-run ledger the cap reads, so extraction spend
 * counts against the $1/org/day cap instead of burning invisibly. A
 * ledger write failure after the model already ran must not turn into
 * a retry that spends again: the draft is returned with an explicit
 * warning that the usage could not be recorded.
 */

export interface MaterialIntakeRequest {
  source: MaterialIntakeSource;
  /** Stored project photo (jobsite photo, or a photo of a note). */
  projectId?: string;
  fileId?: string;
  /** Typed/transcribed note text (handwritten_note without a photo). */
  noteText?: string;
}

export interface MaterialIntakeUsageRecord {
  orgId: string;
  userId: string;
  source: MaterialIntakeSource;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedUsd?: number;
  latencyMs: number;
  /** "failed" when a chargeable live call fell back to the fixture. */
  status: "succeeded" | "failed";
}

export interface RunMaterialIntakeDeps {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
  /** Required for any live call; omission fails closed to the fixture. */
  checkSpendCap?: SpendCapCheck;
  checkOrganizationPolicy?: () => Promise<{ allowModelDrafts: boolean }>;
  /** Resolve {projectId, fileId} to extraction input (storedPhoto.ts). */
  resolvePhoto: (input: {
    projectId: string;
    fileId: string;
    source: MaterialIntakeSource;
  }) => Promise<MaterialIntakeInput>;
  /** Persist live usage to the generation-run ledger. */
  recordUsage: (record: MaterialIntakeUsageRecord) => Promise<void>;
  now?: () => Date;
}

export interface MaterialIntakeResult {
  draft: DraftMaterialList;
  /** Model id on a live extraction; absent for fixture provenance. */
  model?: string;
}

export async function runMaterialIntake(
  actor: { orgId: string; userId: string },
  request: MaterialIntakeRequest,
  deps: RunMaterialIntakeDeps,
): Promise<MaterialIntakeResult> {
  const input: MaterialIntakeInput =
    request.projectId && request.fileId
      ? await deps.resolvePhoto({
          projectId: request.projectId,
          fileId: request.fileId,
          source: request.source,
        })
      : { source: request.source, noteText: request.noteText };

  const { extractor } = await resolveMaterialIntakeExtractor({
    env: deps.env,
    fetchImpl: deps.fetchImpl,
    checkSpendCap: deps.checkSpendCap,
    checkOrganizationPolicy: deps.checkOrganizationPolicy,
  });

  const startedAt = Date.now();
  const extraction: MaterialIntakeExtraction = await extractor.extract(input);
  const latencyMs = Date.now() - startedAt;

  const draft = buildDraftMaterialList(extraction, { now: deps.now?.() });

  // Ledger every chargeable call: a live success, and a chargeable
  // failure that fell back to the fixture (usage carried through).
  if (extraction.provenance === "gemini" || extraction.usage) {
    try {
      await deps.recordUsage({
        orgId: actor.orgId,
        userId: actor.userId,
        source: request.source,
        model: extraction.model,
        inputTokens: extraction.usage?.inputTokens,
        outputTokens: extraction.usage?.outputTokens,
        estimatedUsd: extraction.usage?.estimatedUsd,
        latencyMs,
        status: extraction.provenance === "gemini" ? "succeeded" : "failed",
      });
    } catch {
      // The model call already happened and was charged; failing the
      // request here would invite a retry that spends a second time.
      // Surface the ledger gap on the draft instead of hiding it.
      draft.warnings.push(
        "live extraction usage could not be recorded to the spend ledger; this call may not count against the daily cap",
      );
    }
  }

  return { draft, ...(extraction.model ? { model: extraction.model } : {}) };
}
