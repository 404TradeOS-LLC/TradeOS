const PERMIT_FILING_REQUEST = /^(?:(?:please|(?:can|could|would)\s+you)\s+)?(?:file|submit)\s+(?:(?:a|the|this|that|my|our)\s+)?(?:(?:building|construction|electrical|mechanical|plumbing|roofing|demolition)\s+)?permits?(?=\s|[.!?,]|$)/i;

export function isPermitFilingRequest(message: string): boolean {
  return PERMIT_FILING_REQUEST.test(message.trim());
}
