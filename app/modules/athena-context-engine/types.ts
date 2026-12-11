import type { CanonicalRole } from "../../domain";
import type { AthenaContextUsedEntry, AthenaFreshnessEvidence, AthenaInteractionContext, AthenaProviderSection, AthenaSelectedScope, AthenaWarning } from "../athena-kernel/types";

export type { AthenaFreshnessEvidence, AthenaProviderSection, AthenaSelectedScope };

export const ATHENA_CONTEXT_SECTIONS = ["knowledgeEngine", "dispatch", "weather", "calendar", "customers", "estimates", "costbook", "inventory", "notifications", "memory", "mobile"] as const;
export type AthenaContextSectionName = (typeof ATHENA_CONTEXT_SECTIONS)[number];

export type AthenaContextActivationMode = "eager_minimal" | "lazy_intent" | "explicit_only";
export type AthenaContextSensitivity = "public" | "internal" | "confidential" | "restricted";
export type AthenaContextCriticality = "critical" | "important" | "optional";
export type AthenaContextFailureBehavior = "stop" | "degrade" | "omit";
export type AthenaContextCacheKeyPolicy = "none" | "tenant_actor_permission_input";

export interface AthenaContextProviderInput {
  orgId: string;
  actor: { userId: string; role: CanonicalRole };
  selectedScope: AthenaSelectedScope;
  interaction?: Omit<AthenaInteractionContext, "voiceConfirmation">;
  deadline: Date;
  cancellationSignal: AbortSignal;
  /**
   * The user's message, when the caller has one. Providers that can narrow
   * their data to the question (knowledge, costbook) use it to return
   * query-relevant rows instead of an unfiltered first page. AIE-002.
   * Included in the cache key via scopedInput, so a different question never
   * reuses another question's rows.
   */
  query?: string;
  /**
   * AIE-011 (CodeRabbit round 5, PR #1280): assembler retry hint.
   * When true, providers that attach optional document passages must
   * omit them and return the base payload only. The assembler sets
   * this when a section carrying documents does not fit the aggregate
   * budget, so the base payload survives instead of the whole section
   * being omitted. Providers that carry no documents ignore it.
   */
  excludeDocuments?: boolean;
}

export interface AthenaContextProviderFetchResult<TData> {
  data: TData;
  itemCount: number;
  omittedFields: string[];
  sourceVersion?: string;
  sourceHash?: string;
}

export interface AthenaContextProviderDefinition<TData = unknown> {
  id: string;
  version: string;
  owner: string;
  name: string;
  priority: number;
  section: AthenaContextSectionName;
  description: string;
  permissions: string[];
  activation: AthenaContextActivationMode;
  allowedIntents: string[];
  requiredFeatureFlags?: string[];
  freshnessTtlMs: number;
  timeoutMs: number;
  maxItems: number;
  maxBytes: number;
  sensitivity: AthenaContextSensitivity;
  cacheKeyPolicy: AthenaContextCacheKeyPolicy;
  criticality: AthenaContextCriticality;
  failureBehavior: AthenaContextFailureBehavior;
  provide(input: AthenaContextProviderInput): Promise<AthenaContextProviderFetchResult<TData>>;
}

export interface AthenaContextDiscoveryActor { role: CanonicalRole; featureFlags: string[]; }

export interface AthenaContextAssemblyRequest {
  orgId: string;
  actor: { userId: string; role: CanonicalRole };
  permissions: string[];
  selectedScope: AthenaSelectedScope;
  interaction?: Omit<AthenaInteractionContext, "voiceConfirmation">;
  featureFlags: string[];
  requestedIntents: string[];
  /**
   * DES-4 D3 review (Codex P2, PR #1384): intents derived from the
   * attached selected scope rather than from the user's message.
   * They activate providers exactly like requestedIntents, but a
   * provider activated ONLY by an enrichment intent is admitted
   * after every requested provider, so scope-derived enrichment
   * can never evict context the user actually asked for from the
   * aggregate provider budget. An intent present in both lists is
   * requested, not enrichment.
   */
  enrichmentIntents?: string[];
  explicitSections: AthenaContextSectionName[];
  clientSignal?: AbortSignal;
  /** The user's message, threaded through to providers that search by query. AIE-002. */
  query?: string;
}

export type AthenaContextSectionReasonCode = "activated" | "not_activated" | "denied" | "degraded" | "omitted" | "stopped_by_critical_failure";
export interface AthenaContextAssemblyAudit { section: AthenaContextSectionName; providerId: string; version: string; reasonCode: AthenaContextSectionReasonCode; }
export interface AthenaContextProviderSnapshot {
  section: AthenaProviderSection;
  itemCount: number;
}

export interface AthenaContextAssemblyResult {
  sections: Partial<Record<AthenaContextSectionName, AthenaProviderSection>>;
  contextUsed: AthenaContextUsedEntry[];
  warnings: AthenaWarning[];
  audit: AthenaContextAssemblyAudit[];
  stoppedByCriticalFailure: boolean;
}
