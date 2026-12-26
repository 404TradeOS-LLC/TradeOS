/**
 * In-app project messaging is dark behind PROJECT_MESSAGING_ENABLED on
 * both tiers: the backend 404s every message endpoint while off, and
 * the web surfaces render no thread/composer while off. Enablement
 * needs a notification channel (email/SMS) and an explicit decision —
 * until then messages would sit unseen in the portal.
 */
export function projectMessagingEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.PROJECT_MESSAGING_ENABLED === "true";
}

export const PROJECT_MESSAGE_MAX_LENGTH = 2000;
