/** Extracts the subject of an explicit "price check on ..." lookup. */
export function getPriceCheckSubject(message: string): string | undefined {
  return message.trim()
    .match(/^(?:please\s+)?price\s+check\s+on\s+(.+)$/i)?.[1]
    .replace(/[?.!]+$/, "")
    .trim() || undefined;
}
