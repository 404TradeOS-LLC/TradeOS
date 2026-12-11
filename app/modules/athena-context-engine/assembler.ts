import { scanContextSectionForInjection } from "../athena-security/contextTrust";
import type { AthenaContextUsedEntry, AthenaProviderSection, AthenaWarning } from "../athena-kernel/types";
import { ATHENA_PROVIDER_AGGREGATE_BUDGET } from "./budget";
import { AthenaContextCache, buildAthenaContextCacheKey } from "./cache";
import {
  AthenaContextProviderFetchError,
  athenaContextCriticalProviderFailureWarning,
  athenaContextPossibleInjectionWarning,
  athenaContextProviderCancelledWarning,
  athenaContextProviderDeniedWarning,
  athenaContextProviderInvalidResultWarning,
  athenaContextProviderTimeoutWarning,
  athenaContextProviderUnexpectedErrorWarning,
} from "./errors";
import { hasAllRequiredFeatureFlags, hasAllRequiredPermissions } from "./policy";
import type { AthenaContextRegistry } from "./registry";
import { assertValidContextProviderFetchResult } from "./resultValidation";
import {
  AthenaContextAssemblyAudit,
  AthenaContextAssemblyRequest,
  AthenaContextAssemblyResult,
  AthenaContextProviderDefinition,
  AthenaContextProviderSnapshot,
  AthenaContextSectionName,
} from "./types";

class AthenaContextProviderAbortedError extends Error {
  constructor(public readonly reason: "timeout" | "cancelled") {
    super(`Athena context provider fetch aborted: ${reason}`);
  }
}

async function raceWithTimeout<T>(work: (signal: AbortSignal) => Promise<T>, timeoutMs: number, clientSignal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  let settled = false;
  let rejectAbort!: (error: AthenaContextProviderAbortedError) => void;
  const abortPromise = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const fireAbort = (reason: "timeout" | "cancelled") => {
    if (settled) return;
    settled = true;
    controller.abort();
    rejectAbort(new AthenaContextProviderAbortedError(reason));
  };
  const onClientAbort = () => fireAbort("cancelled");
  clientSignal?.addEventListener("abort", onClientAbort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (clientSignal?.aborted) {
      onClientAbort();
      return await abortPromise;
    }
    timer = setTimeout(() => fireAbort("timeout"), timeoutMs);
    return await Promise.race([work(controller.signal), abortPromise]);
  } finally {
    settled = true;
    clearTimeout(timer);
    clientSignal?.removeEventListener("abort", onClientAbort);
  }
}

function isFieldInteraction(request: AthenaContextAssemblyRequest): boolean {
  return request.interaction?.channel === "mobile" || request.interaction?.channel === "voice";
}

function isActivated(provider: AthenaContextProviderDefinition<unknown>, request: AthenaContextAssemblyRequest): boolean {
  if (
    isFieldInteraction(request)
    && provider.section !== "mobile"
    && (provider.sensitivity === "confidential" || provider.sensitivity === "restricted")
  ) {
    return false;
  }

  switch (provider.activation) {
    case "eager_minimal": return true;
    case "lazy_intent": return provider.allowedIntents.some((intent) => request.requestedIntents.includes(intent) || (request.enrichmentIntents ?? []).includes(intent));
    case "explicit_only": return request.explicitSections.includes(provider.section);
  }
}

// DES-4 D3 review (Codex P2, PR #1384): a provider activated only by a
// scope-derived enrichment intent (never by a user-requested intent, an
// explicit section, or eager activation) is enrichment. Enrichment
// providers are admitted after every requested provider — registry
// priority order is preserved within each tier — so attaching a job
// scope to a price question cannot push the requested Knowledge
// Engine section out of the aggregate provider budget.
function isEnrichmentOnly(provider: AthenaContextProviderDefinition<unknown>, request: AthenaContextAssemblyRequest): boolean {
  if (provider.activation !== "lazy_intent") return false;
  if (provider.allowedIntents.some((intent) => request.requestedIntents.includes(intent))) return false;
  return provider.allowedIntents.some((intent) => (request.enrichmentIntents ?? []).includes(intent));
}

function estimateBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "null", "utf8");
}

// AIE-011 (CodeRabbit round 5, PR #1280): a section carries optional
// document passages when its data has a non-empty `documents` array.
// Only such a section can be rescued by a documents-free retry.
function hasDocuments(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    "documents" in data &&
    Array.isArray((data as { documents?: unknown }).documents) &&
    (data as { documents: unknown[] }).documents.length > 0
  );
}

function buildDeniedSection(provider: AthenaContextProviderDefinition<unknown>, now: string, orgId: string): AthenaProviderSection {
  return {
    status: "denied",
    freshness: { status: "unavailable", fetchedAt: now, cacheHit: false },
    sensitivity: provider.sensitivity,
    source: { providerId: provider.id, providerVersion: provider.version },
    data: null,
    omittedFields: [],
    maxItems: provider.maxItems,
    maxBytes: provider.maxBytes,
    orgId,
  };
}

function buildFailureSection(provider: AthenaContextProviderDefinition<unknown>, now: string, status: "degraded" | "omitted", orgId: string, truncationReason?: string): AthenaProviderSection {
  return {
    status,
    freshness: { status: "unavailable", fetchedAt: now, cacheHit: false },
    sensitivity: provider.sensitivity,
    source: { providerId: provider.id, providerVersion: provider.version },
    data: null,
    omittedFields: [],
    maxItems: provider.maxItems,
    maxBytes: provider.maxBytes,
    orgId,
    ...(truncationReason ? { truncationReason } : {}),
  };
}

function buildOmittedSection(provider: AthenaContextProviderDefinition<unknown>, now: string, truncationReason: string, orgId: string): AthenaProviderSection {
  return {
    status: "omitted",
    freshness: { status: "live", fetchedAt: now, cacheHit: false },
    sensitivity: provider.sensitivity,
    source: { providerId: provider.id, providerVersion: provider.version },
    data: null,
    omittedFields: [],
    maxItems: provider.maxItems,
    maxBytes: provider.maxBytes,
    truncationReason,
    orgId,
  };
}

function warningForFailure(reason: string, providerId: string): AthenaWarning {
  switch (reason) {
    case "timeout": return athenaContextProviderTimeoutWarning(providerId);
    case "cancelled": return athenaContextProviderCancelledWarning(providerId);
    case "invalid_result": return athenaContextProviderInvalidResultWarning(providerId);
    default: return athenaContextProviderUnexpectedErrorWarning(providerId);
  }
}

function cacheHitSection(section: AthenaProviderSection): AthenaProviderSection {
  return { ...section, freshness: { ...section.freshness, status: "fresh", cacheHit: true } };
}

export async function assembleAthenaContext(registry: AthenaContextRegistry, request: AthenaContextAssemblyRequest, cache: AthenaContextCache<AthenaContextProviderSnapshot> = new AthenaContextCache()): Promise<AthenaContextAssemblyResult> {
  const sections: Partial<Record<AthenaContextSectionName, AthenaProviderSection>> = {};
  const contextUsed: AthenaContextUsedEntry[] = [];
  const warnings: AthenaWarning[] = [];
  const audit: AthenaContextAssemblyAudit[] = [];
  let stoppedByCriticalFailure = false;
  let providerCount = 0;
  let aggregateBytes = 0;
  let aggregateEstimatedTokens = 0;

  const tryIncludeProviderSection = (
    provider: AthenaContextProviderDefinition<unknown>,
    { section, itemCount }: AthenaContextProviderSnapshot,
    now: string
  ): boolean => {
    const sectionBytes = estimateBytes(section);
    const sectionEstimatedTokens = Math.ceil(sectionBytes / 4);
    // DES-4 D3 review (Codex P2, PR #1384): an empty section
    // (itemCount 0 — e.g. estimates with no scoped estimate/project,
    // or customers suppressed for a record-scoped turn) carries no
    // facts, so it must not consume one of the aggregate provider
    // slots and evict a later provider that has data. Byte/token
    // budgets still apply to it.
    const consumesProviderSlot = itemCount > 0;
    if (
      (consumesProviderSlot && providerCount + 1 > ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount)
      || aggregateBytes + sectionBytes > ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes
      || aggregateEstimatedTokens + sectionEstimatedTokens > ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens
    ) {
      sections[provider.section] = buildOmittedSection(provider, now, "aggregate_context_budget_exceeded", request.orgId);
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "omitted" });
      return false;
    }

    sections[provider.section] = { ...section, estimatedTokens: sectionEstimatedTokens };
    if (itemCount > 0 && section.data != null) {
      contextUsed.push({ providerId: provider.id, label: provider.name, itemCount });
    }
    if (consumesProviderSlot) providerCount += 1;
    aggregateBytes += sectionBytes;
    aggregateEstimatedTokens += sectionEstimatedTokens;
    return true;
  };

  type ProviderFetchOutcome =
    | { kind: "ok"; snapshot: AthenaContextProviderSnapshot }
    | { kind: "max_bytes_exceeded" }
    | { kind: "failed"; reason: string };

  // Fetch one provider section: race provide() against the provider
  // timeout, validate the result, and build the section. A payload
  // over the provider's own maxBytes omits inline, exactly as before.
  const fetchProviderSection = async (
    provider: AthenaContextProviderDefinition<unknown>,
    excludeDocuments: boolean,
    fetchedAt: Date,
    cacheKey: string | undefined,
  ): Promise<ProviderFetchOutcome> => {
    const deadline = new Date(fetchedAt.getTime() + provider.timeoutMs);
    try {
      const result = await raceWithTimeout(
        (signal) =>
          provider.provide({
            orgId: request.orgId,
            actor: request.actor,
            selectedScope: request.selectedScope,
            interaction: request.interaction,
            deadline,
            cancellationSignal: signal,
            query: request.query,
            ...(excludeDocuments ? { excludeDocuments: true } : {}),
          }),
        provider.timeoutMs,
        request.clientSignal,
      );
      try {
        assertValidContextProviderFetchResult(result);
      } catch {
        throw new AthenaContextProviderFetchError("invalid_result", `Athena context provider "${provider.id}" returned an invalid fetch result`);
      }
      if (result.itemCount > provider.maxItems) {
        return { kind: "failed", reason: "invalid_result" };
      }
      const bytes = estimateBytes(result.data);
      if (bytes > provider.maxBytes) {
        return { kind: "max_bytes_exceeded" };
      }
      const injectionScan = scanContextSectionForInjection(result.data);
      const section: AthenaProviderSection = {
        status: "available",
        freshness: {
          status: "live",
          fetchedAt: fetchedAt.toISOString(),
          cacheHit: false,
          sourceVersion: result.sourceVersion,
          sourceHash: result.sourceHash,
          ...(cacheKey ? { ttlMs: provider.freshnessTtlMs, expiresAt: new Date(fetchedAt.getTime() + provider.freshnessTtlMs).toISOString() } : {}),
        },
        sensitivity: provider.sensitivity,
        source: { providerId: provider.id, providerVersion: provider.version },
        data: result.data,
        omittedFields: result.omittedFields,
        maxItems: provider.maxItems,
        maxBytes: provider.maxBytes,
        estimatedTokens: Math.ceil(bytes / 4),
        injectionScan,
        // AIE-002: tenant stamp. The renderer only renders sections whose
        // stamp equals the requesting organization; this is what makes the
        // provider boundary fail-closed against foreign-tenant sections.
        orgId: request.orgId,
      };
      const snapshot = { section, itemCount: result.itemCount };
      if (injectionScan.suspicious) warnings.push(athenaContextPossibleInjectionWarning(provider.id, injectionScan.matchedPatternNames));
      return { kind: "ok", snapshot };
    } catch (error) {
      const reason = error instanceof AthenaContextProviderAbortedError ? error.reason : error instanceof AthenaContextProviderFetchError ? error.reason : "unexpected_error";
      return { kind: "failed", reason };
    }
  };

  // AIE-011 (CodeRabbit round 5, PR #1280): documents must not evict
  // the base payload. If a section carrying documents does not fit
  // the aggregate budget, refetch it without documents and include
  // the base payload instead of omitting the whole section. The
  // retry records "documents" in omittedFields so the degradation is
  // visible, and the retried snapshot is never cached under the
  // full-payload key. Returns the included snapshot, or null when
  // the base payload does not fit either. A provider-count limit
  // cannot be fixed by dropping documents, so it is not retried.
  const retrySectionWithoutDocuments = async (
    provider: AthenaContextProviderDefinition<unknown>,
    snapshot: AthenaContextProviderSnapshot,
    cacheKey: string | undefined,
  ): Promise<AthenaContextProviderSnapshot | null> => {
    if (!hasDocuments(snapshot.section.data)) return null;
    if (snapshot.itemCount > 0 && providerCount + 1 > ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount) return null;
    const retriedAt = new Date();
    const retried = await fetchProviderSection(provider, true, retriedAt, cacheKey);
    if (retried.kind !== "ok") return null;
    const retriedSnapshot: AthenaContextProviderSnapshot = {
      ...retried.snapshot,
      section: {
        ...retried.snapshot.section,
        omittedFields: [...retried.snapshot.section.omittedFields, "documents"],
      },
    };
    if (!tryIncludeProviderSection(provider, retriedSnapshot, retriedAt.toISOString())) return null;
    return retriedSnapshot;
  };

  // Requested providers first (registry priority order), then
  // enrichment-only providers (same order). Array.prototype.sort is
  // stable, so priority order survives within each tier.
  const orderedProviders = [...registry.list()].sort(
    (left, right) => Number(isEnrichmentOnly(left, request)) - Number(isEnrichmentOnly(right, request))
  );
  for (const provider of orderedProviders) {
    if (stoppedByCriticalFailure) {
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "stopped_by_critical_failure" });
      continue;
    }
    if (!isActivated(provider, request)) {
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "not_activated" });
      continue;
    }
    const authorized = hasAllRequiredPermissions(request.actor.role, provider.permissions) && hasAllRequiredFeatureFlags(provider.requiredFeatureFlags, request.featureFlags);
    if (!authorized) {
      sections[provider.section] = buildDeniedSection(provider, new Date().toISOString(), request.orgId);
      warnings.push(athenaContextProviderDeniedWarning(provider.section));
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "denied" });
      continue;
    }

    if (providerCount >= ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount) {
      sections[provider.section] = buildOmittedSection(provider, new Date().toISOString(), "aggregate_context_provider_limit_exceeded", request.orgId);
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "omitted" });
      continue;
    }

    // AIE-002: the query is part of the cache key (via scopedInput) so a
    // different question never reuses another question's provider rows.
    const scopedInput = { selectedScope: request.selectedScope, ...(request.query ? { query: request.query } : {}) };
    const cacheKey = provider.cacheKeyPolicy === "tenant_actor_permission_input"
      ? buildAthenaContextCacheKey({
          orgId: request.orgId,
          actorUserId: request.actor.userId,
          actorRole: request.actor.role,
          effectivePermissions: request.permissions,
          providerId: provider.id,
          providerVersion: provider.version,
          scopedInput,
        })
      : undefined;
    const cached = cacheKey ? cache.get(cacheKey) : undefined;
    if (cached) {
      const cachedSection = cacheHitSection(cached.section);
      if (tryIncludeProviderSection(provider, { ...cached, section: cachedSection }, new Date().toISOString())) {
        if (cachedSection.injectionScan?.suspicious) warnings.push(athenaContextPossibleInjectionWarning(provider.id, cachedSection.injectionScan.matchedPatternNames));
      } else {
        // AIE-011: a cached section carrying documents that no longer
        // fits the aggregate budget retries without them instead of
        // dropping the base payload. The retry fetch already records
        // an injection warning if the retried payload is suspicious.
        const retried = await retrySectionWithoutDocuments(provider, cached, cacheKey);
        if (!retried) continue;
      }
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "activated" });
      continue;
    }

    const fetchedAt = new Date();
    const outcome = await fetchProviderSection(provider, false, fetchedAt, cacheKey);
    if (outcome.kind === "max_bytes_exceeded") {
      sections[provider.section] = buildOmittedSection(provider, fetchedAt.toISOString(), "max_bytes_exceeded", request.orgId);
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "omitted" });
      continue;
    }
    if (outcome.kind === "ok") {
      if (cacheKey) cache.set(cacheKey, outcome.snapshot, provider.freshnessTtlMs);
      if (!tryIncludeProviderSection(provider, outcome.snapshot, fetchedAt.toISOString())) {
        const retried = await retrySectionWithoutDocuments(provider, outcome.snapshot, cacheKey);
        if (!retried) continue;
      }
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "activated" });
      continue;
    }
    if (provider.criticality === "critical" || provider.failureBehavior === "stop") {
      stoppedByCriticalFailure = true;
      warnings.push(athenaContextCriticalProviderFailureWarning(provider.id));
      audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: "stopped_by_critical_failure" });
      continue;
    }
    const status = provider.failureBehavior === "degrade" ? "degraded" : "omitted";
    sections[provider.section] = buildFailureSection(provider, fetchedAt.toISOString(), status, request.orgId, `provider_${outcome.reason}`);
    warnings.push(warningForFailure(outcome.reason, provider.id));
    audit.push({ section: provider.section, providerId: provider.id, version: provider.version, reasonCode: status });
  }

  return { sections, contextUsed, warnings, audit, stoppedByCriticalFailure };
}
