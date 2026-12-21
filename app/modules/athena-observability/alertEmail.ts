// Athena observability alert email delivery (A10 "Alerts" follow-up to the
// Gemini spend cap, PR #1144).
//
// applyAthenaAlertEvaluations only returns rows it wrote this run, but a
// returned "active" row may be brand-new, reactivated, or merely still
// firing since the last run. Only the first two get an email: a create or
// reactivate resets firstSeenAt to the same instant as lastSeenAt, while a
// still-firing row keeps its original firstSeenAt, so the two timestamps
// distinguish them without extending the AthenaAlertRecord contract. A
// returned "resolved" row always just transitioned this run (apply only
// returns rows it resolved), so every resolved row gets an email.
//
// Delivery is best-effort: the athena_alerts row is the durable record, so
// a failed send is reported per alert and never throws the whole run. The
// recipient comes from ATHENA_ALERT_EMAIL_RECIPIENT; while it is unset the
// caller skips delivery (and logs that) rather than guessing an address.

import { emailService, type EmailService } from "../email/service";
import type { AthenaAlertRecord } from "./types";

// Create/reactivate writes firstSeenAt and lastSeenAt from the same `now`
// (alerts.ts), so the two timestamps serialize identically. A 2s tolerance
// absorbs any clock/serialization skew without ever matching a genuinely
// continuing alert, whose firstSeenAt is at least one evaluation cadence
// (15 minutes) older than its lastSeenAt.
export const NEW_ALERT_TIMESTAMP_TOLERANCE_MS = 2_000;

// Test seam: any object with the sendAthenaAlert method (the real
// EmailService singleton by default).
export type AthenaAlertEmailSender = Pick<EmailService, "sendAthenaAlert">;

export function resolveAlertEmailRecipient(): string | null {
  const raw = process.env.ATHENA_ALERT_EMAIL_RECIPIENT?.trim();
  return raw ? raw : null;
}

// Marked test-alert mode (Dec 17, 2026 proof packet follow-up): the cron
// route's ?test=true sends ONE clearly-marked email to the configured
// recipient so delivery can be proved on a quiet staging org without
// manufacturing a firing condition. Decision: no athena_alerts row is
// written and no rule evaluation runs in test mode — it proves route
// auth + recipient + Resend delivery only, and never pollutes alert
// state with a fake firing row. Allowed only on a non-production
// deployment: Vercel Preview (staging) or an explicit
// APP_ENVIRONMENT=staging runtime. VERCEL_ENV is the discriminator
// because Vercel sets NODE_ENV=production on Preview too (mirrors
// app/domain/stagingAuth.ts). Production always refuses, even with a
// valid CRON_SECRET bearer.
export function isAthenaAlertTestModeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  const appEnv = env.APP_ENVIRONMENT?.trim().toLowerCase();
  if (vercelEnv === "production" || appEnv === "production" || appEnv === "prod") return false;
  if (vercelEnv === "preview") return true;
  if (!vercelEnv && appEnv === "staging") return true;
  return false;
}

export const ATHENA_TEST_ALERT_RULE_ID = "test_alert";

export async function deliverAthenaTestAlertEmail(input: {
  orgId: string;
  recipient: string;
  emailService?: AthenaAlertEmailSender;
  now?: Date;
}): Promise<AthenaAlertEmailDeliveryResult> {
  const sender = input.emailService ?? emailService;
  const timestamp = (input.now ?? new Date()).toISOString();
  try {
    const result = await sender.sendAthenaAlert({
      to: input.recipient,
      orgId: input.orgId,
      ruleId: ATHENA_TEST_ALERT_RULE_ID,
      dedupeKey: ATHENA_TEST_ALERT_RULE_ID,
      severity: "info",
      status: "active",
      summary:
        "TEST alert from the Athena observability pipeline (staging delivery proof). " +
        "No alert is firing and no action is needed.",
      firstSeenAt: timestamp,
      lastSeenAt: timestamp,
      resolvedAt: null,
      test: true,
    });
    if (result.sent) return { emailed: 1, skipped: 0, failures: [] };
    return {
      emailed: 0,
      skipped: 0,
      failures: [{
        ruleId: ATHENA_TEST_ALERT_RULE_ID,
        dedupeKey: ATHENA_TEST_ALERT_RULE_ID,
        status: "active",
        error: "email delivery skipped: transactional email is not configured",
      }],
    };
  } catch (error) {
    return {
      emailed: 0,
      skipped: 0,
      failures: [{
        ruleId: ATHENA_TEST_ALERT_RULE_ID,
        dedupeKey: ATHENA_TEST_ALERT_RULE_ID,
        status: "active",
        error: error instanceof Error ? error.message : String(error),
      }],
    };
  }
}

export function isNewlyFiringAlert(alert: AthenaAlertRecord): boolean {
  if (alert.status !== "active") return false;
  const firstSeen = Date.parse(alert.firstSeenAt);
  const lastSeen = Date.parse(alert.lastSeenAt);
  if (!Number.isFinite(firstSeen) || !Number.isFinite(lastSeen)) return false;
  return Math.abs(lastSeen - firstSeen) <= NEW_ALERT_TIMESTAMP_TOLERANCE_MS;
}

export function isNewlyResolvedAlert(alert: AthenaAlertRecord): boolean {
  return alert.status === "resolved";
}

export function selectMailableAlerts(alerts: readonly AthenaAlertRecord[]): {
  firing: AthenaAlertRecord[];
  resolved: AthenaAlertRecord[];
} {
  return {
    firing: alerts.filter(isNewlyFiringAlert),
    resolved: alerts.filter(isNewlyResolvedAlert),
  };
}

export interface AthenaAlertEmailFailure {
  ruleId: string;
  dedupeKey: string;
  status: "active" | "resolved";
  error: string;
}

export interface AthenaAlertEmailDeliveryResult {
  emailed: number;
  skipped: number;
  failures: AthenaAlertEmailFailure[];
}

export async function deliverAthenaAlertEmails(input: {
  orgId: string;
  recipient: string;
  alerts: readonly AthenaAlertRecord[];
  emailService?: AthenaAlertEmailSender;
}): Promise<AthenaAlertEmailDeliveryResult> {
  const { firing, resolved } = selectMailableAlerts(input.alerts);
  const mailable = [...firing, ...resolved];
  const sender = input.emailService ?? emailService;
  const failures: AthenaAlertEmailFailure[] = [];
  let emailed = 0;

  for (const alert of mailable) {
    try {
      const result = await sender.sendAthenaAlert({
        to: input.recipient,
        orgId: input.orgId,
        ruleId: alert.ruleId,
        dedupeKey: alert.dedupeKey,
        severity: alert.severity,
        status: alert.status,
        summary: alert.summary,
        firstSeenAt: alert.firstSeenAt,
        lastSeenAt: alert.lastSeenAt,
        resolvedAt: alert.resolvedAt,
      });
      if (result.sent) {
        emailed += 1;
      } else {
        // Non-production skip (transactional email not configured): the
        // alert was not delivered, so report it rather than counting it
        // as sent. In production the service throws instead of skipping.
        failures.push({
          ruleId: alert.ruleId,
          dedupeKey: alert.dedupeKey,
          status: alert.status,
          error: "email delivery skipped: transactional email is not configured",
        });
      }
    } catch (error) {
      failures.push({
        ruleId: alert.ruleId,
        dedupeKey: alert.dedupeKey,
        status: alert.status,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { emailed, skipped: input.alerts.length - mailable.length, failures };
}
