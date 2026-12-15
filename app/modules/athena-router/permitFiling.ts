const PERMIT_FILING_REQUEST = /^(?:please\s+)?(?<directAddress>(?:can|could|would)\s+you\s+)?(?:file|submit)\s+(?:(?:an?|the|this|that|my|our)\s+)?(?:(?:building|construction|electrical|mechanical|plumbing|roofing|demolition)\s+)?permits?(?:\s+applications?)?(?=\s|[.!?,]|$)/i;

export function isPermitFilingRequest(message: string): boolean {
  const request = message.trim();
  const match = PERMIT_FILING_REQUEST.exec(request);
  if (!match) return false;

  // “File a permit?” can introduce an advisory question. A request addressed
  // directly to Athena, such as “Could you file a permit?”, asks it to act.
  return Boolean(match.groups?.directAddress) || !request.slice(match[0].length).trimStart().startsWith("?");
}
