/** Extracts the subject from supported price-check and conversational pricing questions. */
export function getPriceCheckSubject(message: string): string | undefined {
  const question = message.trim();
  const subject = question.match(/^(?:please\s+)?price\s+check\s+on\s+(.+)$/i)?.[1]
    ?? question.match(/^what(?:['’]s|\s+is)\s+(.+?)\s+running\s+these\s+days[?.!]*$/i)?.[1];
  return subject?.replace(/[?.!]+$/, "").trim() || undefined;
}
