import {
  resolveMaterialIntakeExtractor,
  type FetchLike,
  type SpendReservation,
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
 * Spend posture (audit OPS-3): the caller wires reserveSpend to the
 * atomic reserve-before-call ledger path (fail-closed in
 * resolveMaterialIntakeExtractor — no seam, no live call), so parallel
 * extractions cannot each pass a stale pre-spend check. After the
 * call, settleUsage settles the reservation with actuals (or releases
 * it when nothing chargeable happened). A settle failure after the
 * model already ran must not turn into a retry that spends again: the
 * draft is returned with an explicit warning.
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
  /** "failed" when a chargeable live call fell back to the fixture;
   * "cancelled" releases a reservation nothing chargeable used. */
  status: "succeeded" | "failed" | "cancelled";
  reservationId?: string;
}

export interface RunMaterialIntakeDeps {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
  /** Required for any live call; omission fails closed to the fixture. */
  reserveSpend?: SpendReservation;
  checkOrganizationPolicy?: () => Promise<{ allowModelDrafts: boolean }>;
  /** Resolve {projectId, fileId} to extraction input (storedPhoto.ts). */
  resolvePhoto: (input: {
    projectId: string;
    fileId: string;
    source: MaterialIntakeSource;
  }) => Promise<MaterialIntakeInput>;
  /** Settle/release the spend reservation in the generation-run ledger. */
  settleUsage: (record: MaterialIntakeUsageRecord) => Promise<void>;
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

  const { extractor, reservationId } = await resolveMaterialIntakeExtractor({
    env: deps.env,
    fetchImpl: deps.fetchImpl,
    reserveSpend: deps.reserveSpend,
    checkOrganizationPolicy: deps.checkOrganizationPolicy,
  });

  const startedAt = Date.now();
  let extraction: MaterialIntakeExtraction;
  try {
    extraction = await extractor.extract(input);
  } catch (error) {
    // Input-validation refusal: nothing chargeable happened, so
    // release the reservation instead of letting it wedge the cap
    // until it expires.
    if (reservationId) {
      await deps
        .settleUsage({
          orgId: actor.orgId,
          userId: actor.userId,
          source: request.source,
          latencyMs: Date.now() - startedAt,
          status: "cancelled",
          reservationId,
        })
        .catch(() => undefined);
    }
    throw error;
  }
  const latencyMs = Date.now() - startedAt;

  const draft = buildDraftMaterialList(extraction, { now: deps.now?.() });

  // Settle every reservation: actuals for a chargeable call (live
  // success, or chargeable failure that fell back to the fixture),
  // release when nothing chargeable happened.
  if (extraction.provenance === "gemini" || extraction.usage || reservationId) {
    try {
      await deps.settleUsage({
        orgId: actor.orgId,
        userId: actor.userId,
        source: request.source,
        model: extraction.model,
        inputTokens: extraction.usage?.inputTokens,
        outputTokens: extraction.usage?.outputTokens,
        estimatedUsd: extraction.usage?.estimatedUsd,
        latencyMs,
        status:
          extraction.provenance === "gemini"
            ? "succeeded"
            : extraction.usage
              ? "failed"
              : "cancelled",
        reservationId,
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
