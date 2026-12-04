// Shared home for name matching between a scope line title and a candidate
// record name. AIE-009: the two copies this replaces (service.ts and
// structuredEstimator.ts) returned 84 whenever one normalized name contained
// the other as a raw substring, so "wall" matched "wallpaper", "door"
// matched "indoor", and "window" matched "windows" — all above the
// 75-point acceptance bar (MIN_TARGET_MATCH_SCORE in structuredEstimator.ts).
// The 84 now requires whole-word / whole-phrase containment; a partial-word
// match falls through to token-overlap scoring. Self-contained on purpose:
// structuredEstimator.ts imports this module, so importing its exported
// normalizeText back would be a cycle — this module normalizes on its own.

function normalizeNameText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function tokenizeNameText(value: string): string[] {
  return normalizeNameText(value).split(" ").filter(Boolean);
}

function containsTokenSubsequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((token, offset) => haystack[start + offset] === token)) return true;
  }
  return false;
}

export function scoreNameMatch(source: string, target: string): number {
  const sourceNormalized = normalizeNameText(source);
  const targetNormalized = normalizeNameText(target);
  if (sourceNormalized === targetNormalized) return 100;

  const sourceTokens = tokenizeNameText(source);
  const targetTokens = tokenizeNameText(target);
  if (
    containsTokenSubsequence(targetTokens, sourceTokens) ||
    containsTokenSubsequence(sourceTokens, targetTokens)
  ) {
    return 84;
  }

  const sourceTokenSet = new Set(sourceTokens);
  const targetTokenSet = new Set(targetTokens);
  const overlap = [...sourceTokenSet].filter((token) => targetTokenSet.has(token)).length;
  const denominator = Math.max(sourceTokenSet.size, targetTokenSet.size, 1);
  return Math.round((overlap / denominator) * 100);
}
