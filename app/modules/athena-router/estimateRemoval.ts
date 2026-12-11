const ESTIMATE_LINE_REMOVAL_REQUEST = /^(?:(?:please|(?:can|could|would)\s+you)\s+)?take\s+[^.!?\r\n]*?\bline(?:\s+item)?\s+off\s+(?:the|this|that)\s+estimate[.!?]*$/i;

export function isEstimateLineRemovalRequest(message: string): boolean {
  return ESTIMATE_LINE_REMOVAL_REQUEST.test(message.trim());
}
