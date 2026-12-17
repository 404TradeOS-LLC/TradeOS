// Interrogative dispatch questions (2026-12-16 staging acceptance,
// Row 12b): "When is the dispatch scheduled to start for project …?"
// asks about an existing schedule and is read-only, even though bare
// "dispatch" is a mutation keyword in both classifiers. Only the
// interrogative forms match — a bare "dispatch scheduled" alternative
// also matched imperatives ("Cancel the dispatch scheduled for
// tomorrow", "Dispatch scheduled crew at 7"), pulling mutation
// requests onto the read-only path (Codex P2 / CodeRabbit minor on
// PR #1455). Shared by athena-router/classifier.ts and
// athena-kernel/policy.ts so the two carve-outs cannot drift.
const INTERROGATIVE_DISPATCH_PATTERNS: readonly RegExp[] = [
  /\bwhen is the dispatch\b/i,
  /\bwhat time is the dispatch\b/i,
];

/** True only for interrogative dispatch-schedule questions, never imperatives. */
export function isInterrogativeDispatchQuestion(message: string): boolean {
  return INTERROGATIVE_DISPATCH_PATTERNS.some((pattern) => pattern.test(message));
}

const PROJECT_ID_PATTERN =
  /\bproject\s+([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\b/i;

/**
 * Extracts an explicit project GUID named in a dispatch question
 * ("… for project <guid>?") so the kernel can scope the authorized
 * dispatch context to that project instead of the first page of
 * organization jobs. Explicit identifiers only, mirroring
 * assignRequest.ts — the GUID is still resolved through the
 * actor-scoped dispatch provider (JobsService + RLS), so naming a
 * project the actor cannot see yields no jobs, never a leak.
 */
export function parseDispatchQuestionProjectId(message: string): string | null {
  return PROJECT_ID_PATTERN.exec(message)?.[1] ?? null;
}
