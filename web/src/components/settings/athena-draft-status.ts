import type { SettingsStatusItem } from "./settings-schema";

const label = "Model drafts";
const unknownStatus: SettingsStatusItem = {
  label,
  value: "Status unavailable",
  description: "TradeOS could not check draft configuration.",
};

export function getAthenaDraftStatus(configuration: unknown): SettingsStatusItem {
  if (!configuration || typeof configuration !== "object" ||
      !("version" in configuration) || configuration.version !== 1 ||
      !("state" in configuration)) {
    return unknownStatus;
  }

  switch (configuration.state) {
    case "effective":
      if (!("provider" in configuration)) return unknownStatus;
      if (configuration.provider === "google") {
        return { label, value: "Configured", description: "Deployment settings permit Google Gemini drafts." };
      }
      if (configuration.provider === "fake") {
        return { label, value: "Test mode", description: "This deployment uses the Athena test provider." };
      }
      return unknownStatus;
    case "restricted": {
      const reason = "reason" in configuration ? configuration.reason : undefined;
      if (reason === "monthly-spend-disabled") {
        return { label, value: "Restricted", description: "Monthly spending configuration has paused real model drafts." };
      }
      const description = reason === "daily-spend-disabled"
        ? "Deployment settings have paused real model drafts."
        : "Drafts are disabled by deployment settings.";
      return { label, value: "Restricted", description };
    }
    case "unconfigured":
      return { label, value: "Unconfigured", description: "The deployment is missing provider configuration." };
    case "unavailable":
      return { label, value: "Unavailable", description: "The deployment has no enabled draft provider." };
    default:
      return unknownStatus;
  }
}
