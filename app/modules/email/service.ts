import { createHash } from "node:crypto";
import { renderTradeOsEmail } from "./brand";
import { waitUntil } from "@vercel/functions";
import { logWarn } from "../../backend/logging";
import type { EmailDocumentPayload, EmailProviderRequest } from "./outbox";
import type { DocumentEmailKind } from "./deliveryJournal";

const RESEND_API_URL = "https://api.resend.com/emails";
/** Provider send timeout; the outbox dispatcher budgets claim-lease time against it. */
export const RESEND_SEND_TIMEOUT_MS = 10_000;
const PASSWORD_RESET_PATH = "/reset-password";
const TEAM_INVITE_PATH = "/invite/accept";
const CUSTOMER_PORTAL_PATH = "/customer-portal/access";

export interface EmailSendResult {
  sent: boolean;
  providerMessageId?: string;
  skipped?: boolean;
}

export interface PasswordResetEmailInput {
  to: string;
  token: string;
  expiresAt: Date;
}

export interface CustomerPortalAccessEmailInput {
  to: string;
  token: string;
  expiresAt: Date;
}

export interface TeamInviteEmailInput {
  to: string;
  role: "dispatcher" | "technician";
  token: string;
  expiresAt: Date;
}

// One Athena observability alert transition (newly firing, reactivated, or
// newly resolved) addressed to the operator mailbox. Plain fields on
// purpose: the email module stays domain-agnostic and does not import
// Athena's record types - the delivery module maps AthenaAlertRecord onto
// this shape.
export interface AthenaAlertEmailInput {
  to: string;
  orgId: string;
  ruleId: string;
  dedupeKey: string;
  severity: string;
  status: "active" | "resolved";
  summary: string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  // Marked staging delivery-proof email (cron route ?test=true, gated
  // non-production in alertEmail.ts). Subject/body say TEST so it can
  // never be mistaken for a real firing alert; no alert row exists.
  test?: boolean;
}

interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  // Marked test sends always use the inline subject/body: the published
  // dashboard template has no test-marker variable, so template mode
  // would silently drop the TEST marking the proof depends on.
  forceInline?: boolean;
  template: {
    id: "tradeos-password-reset" | "tradeos-team-invitation" | "tradeos-customer-portal-access" | "tradeos-athena-alert" | "tradeos-security-notice";
    variables: Record<string, string>;
  };
}

interface ResendSendResponse {
  id?: unknown;
}

export type EmailDispatchScheduler = (send: () => Promise<void>) => void;

/**
 * Bounded provider failure. Carries only the HTTP status so the S074
 * outbox dispatcher can classify retryable vs terminal without parsing
 * messages or persisting provider response bodies.
 */
/**
 * The only provider error codes retained anywhere. Resend returns these in
 * the error body's `name` field for idempotency conflicts:
 * concurrent_idempotent_requests is documented safe to retry, while
 * invalid_idempotent_request (same key, different body) is terminal. Every
 * other provider value is dropped so raw provider messages never persist.
 */
export type EmailProviderErrorCode = "concurrent_idempotent_requests" | "invalid_idempotent_request";

export function allowlistedEmailProviderErrorCode(value: unknown): EmailProviderErrorCode | undefined {
  return value === "concurrent_idempotent_requests" || value === "invalid_idempotent_request" ? value : undefined;
}

export class EmailProviderError extends Error {
  readonly statusCode: number;
  readonly providerCode?: EmailProviderErrorCode;

  constructor(statusCode: number, providerCode?: unknown) {
    super("Resend email request failed (" + statusCode + ")");
    this.name = "EmailProviderError";
    this.statusCode = statusCode;
    const allowlisted = allowlistedEmailProviderErrorCode(providerCode);
    if (allowlisted) this.providerCode = allowlisted;
  }
}

/**
 * Stable provider Idempotency-Key identity for one issued bearer token.
 * The S074 outbox stores this exact value at issuance and every retry
 * re-sends under it, so an ambiguous provider result is reconciled by
 * idempotency replay — never by minting a new token (which would change
 * the key and, for portal links, revoke the staff-issued link).
 */
export function providerIdempotencyKeyFor(
  kind: "password_reset" | "team_invite" | "customer_portal_access" | "security_notice",
  token: string,
): string {
  const prefix = {
    password_reset: "password-reset-",
    team_invite: "team-invite-",
    customer_portal_access: "customer-portal-access-",
    security_notice: "security-notice-",
  }[kind];
  return prefix + digest(token);
}

/**
 * Stable provider Idempotency-Key for one document-send transition. The
 * seed names the exact transition (org + document + sentAt instant), so a
 * dispatch retry replays the same key while a later resend — a new
 * transition with a new sentAt — is a genuinely new email.
 */
export function documentProviderIdempotencyKeyFor(kind: DocumentEmailKind, seed: string): string {
  return (kind === "invoice_sent" ? "invoice-sent-" : "proposal-sent-") + digest(seed);
}

/** Names-only configuration check; never exposes values. */
export function isTransactionalEmailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim() && env.APP_BASE_URL?.trim());
}

interface ResponseLifecycle {
  once(event: "finish", listener: () => void): unknown;
}

export function scheduleEmailInBackground(send: () => Promise<void>): void {
  try {
    waitUntil(send());
  } catch {
    setImmediate(() => {
      void send();
    });
  }
}

export function scheduleEmailAfterResponse(response: ResponseLifecycle, send: () => Promise<void>): void {
  const afterResponse = new Promise<void>((resolve) => {
    response.once("finish", resolve);
  });

  const delivery = afterResponse.then(send);
  try {
    waitUntil(delivery);
  } catch {
    void delivery;
  }
}

/**
 * Message construction for the three bearer-link kinds, shared by the
 * direct send path and the S074 outbox provider-request freeze so both
 * render the identical request representation from the same inputs.
 */
function passwordResetMessage(input: PasswordResetEmailInput, env: NodeJS.ProcessEnv): EmailMessage {
  const resetUrl = buildActionUrl(PASSWORD_RESET_PATH, input.token, env);
  const expiresAt = input.expiresAt.toISOString();

  return {
    to: input.to,
    template: {
      id: "tradeos-password-reset",
      variables: { RESET_URL: resetUrl, EXPIRES_AT: expiresAt },
    },
    subject: "Reset your TradeOS password",
    html: [
      "<p>We received a request to reset your TradeOS password.</p>",
      "<p><a href=\"" + escapeHtml(resetUrl) + "\">Reset your password</a></p>",
      "<p>This link expires at " + escapeHtml(expiresAt) + ".</p>",
      "<p>If you did not request this, you can safely ignore this email.</p>",
    ].join(""),
    text: [
      "We received a request to reset your TradeOS password.",
      "Reset your password: " + resetUrl,
      "This link expires at " + expiresAt + ".",
      "If you did not request this, you can safely ignore this email.",
    ].join("\n\n"),
    idempotencyKey: providerIdempotencyKeyFor("password_reset", input.token),
  };
}

function teamInviteMessage(input: TeamInviteEmailInput, env: NodeJS.ProcessEnv): EmailMessage {
  const inviteUrl = buildActionUrl(TEAM_INVITE_PATH, input.token, env);
  const expiresAt = input.expiresAt.toISOString();
  const role = input.role === "technician" ? "Technician" : "Dispatcher";

  return {
    to: input.to,
    template: {
      id: "tradeos-team-invitation",
      variables: { ROLE: role, INVITE_URL: inviteUrl, EXPIRES_AT: expiresAt },
    },
    subject: "You have been invited to TradeOS",
    html: [
      "<p>You have been invited to join a TradeOS workspace as a " + escapeHtml(role) + ".</p>",
      "<p><a href=\"" + escapeHtml(inviteUrl) + "\">Accept your TradeOS invitation</a></p>",
      "<p>This invitation expires at " + escapeHtml(expiresAt) + ".</p>",
    ].join(""),
    text: [
      "You have been invited to join a TradeOS workspace as a " + role + ".",
      "Accept your invitation: " + inviteUrl,
      "This invitation expires at " + expiresAt + ".",
    ].join("\n\n"),
    idempotencyKey: providerIdempotencyKeyFor("team_invite", input.token),
  };
}

function customerPortalAccessMessage(input: CustomerPortalAccessEmailInput, env: NodeJS.ProcessEnv): EmailMessage {
  const accessUrl = buildActionUrl(CUSTOMER_PORTAL_PATH, input.token, env);
  const expiresAt = input.expiresAt.toISOString();

  return {
    to: input.to,
    template: {
      id: "tradeos-customer-portal-access",
      variables: { PORTAL_URL: accessUrl, EXPIRES_AT: expiresAt },
    },
    subject: "Your TradeOS customer portal is ready",
    html: [
      "<p>Your contractor has shared a secure TradeOS project portal with you.</p>",
      "<p><a href=\"" + escapeHtml(accessUrl) + "\">Open your customer portal</a></p>",
      "<p>This private link expires at " + escapeHtml(expiresAt) + " and can only be used once.</p>",
      "<p>If you were not expecting this, you can safely ignore this email.</p>",
    ].join(""),
    text: [
      "Your contractor has shared a secure TradeOS project portal with you.",
      "Open your customer portal: " + accessUrl,
      "This private link expires at " + expiresAt + " and can only be used once.",
      "If you were not expecting this, you can safely ignore this email.",
    ].join("\n\n"),
    idempotencyKey: providerIdempotencyKeyFor("customer_portal_access", input.token),
  };
}
const SECURITY_NOTICE_TEXT: Record<string, string> = {
  totp_enrolled: "Two-factor authentication was enabled for your TradeOS account.",
  totp_replaced: "The authenticator for your TradeOS account was replaced. Your recovery codes were regenerated.",
  totp_disabled: "Two-factor authentication was disabled for your TradeOS account.",
  recovery_code_used: "A recovery code was used to sign in to your TradeOS account.",
  recovery_codes_regenerated: "New recovery codes were generated for your TradeOS account. Previous codes no longer work.",
  totp_locked_out: "Two-factor verification was temporarily locked after repeated incorrect codes.",
  mfa_policy_changed: "The two-factor authentication policy for your organization was changed.",
};

function securityNoticeMessage(input: { to: string; token: string; notice?: string }): EmailMessage {
  const line = SECURITY_NOTICE_TEXT[input.notice ?? ""] ?? "A security change was made to your TradeOS account.";
  return {
    to: input.to,
    template: {
      id: "tradeos-security-notice",
      variables: { NOTICE: line },
    },
    subject: "TradeOS security notice",
    html: [
      "<p>" + escapeHtml(line) + "</p>",
      "<p>If this was not you, sign in and review Settings &rarr; Security, and change your password.</p>",
    ].join(""),
    text: [line, "If this was not you, sign in and review Settings -> Security, and change your password."].join("\n\n"),
    idempotencyKey: providerIdempotencyKeyFor("security_notice", input.token),
  };
}

export type EmailOutboxKind = "password_reset" | "team_invite" | "customer_portal_access" | "security_notice";

/**
 * Freeze the exact provider request body for one outbox row from the
 * configuration in effect right now (sender identity, app base URL baked
 * into the action link, template mode, rendered subject/body). Returns
 * null when configuration is incomplete or invalid, in which case the
 * dispatcher freezes the request from complete configuration before the
 * first send instead — a request is never frozen from partial config.
 */
export function buildEmailProviderRequest(
  kind: EmailOutboxKind,
  input: { to: string; token: string; expiresAt: Date; role?: "dispatcher" | "technician"; notice?: string },
  env: NodeJS.ProcessEnv = process.env,
): EmailProviderRequest | null {
  const from = env.EMAIL_FROM?.trim();
  const baseUrl = env.APP_BASE_URL?.trim();
  if (!from || !baseUrl) return null;
  let parsedBaseUrl: URL;
  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    return null;
  }
  if (env.NODE_ENV === "production" && parsedBaseUrl.protocol !== "https:") return null;
  const message =
    kind === "password_reset"
      ? passwordResetMessage(input, env)
      : kind === "team_invite"
        ? teamInviteMessage({ ...input, role: input.role ?? "dispatcher" }, env)
        : kind === "security_notice"
          ? securityNoticeMessage(input)
          : customerPortalAccessMessage(input, env);
  // Published Resend templates are opt-in (see send()); the frozen body
  // captures whichever representation was in effect at freeze time.
  if (env.RESEND_TEMPLATE_MODE === "dashboard" && kind !== "security_notice") {
    return {
      from,
      to: [message.to],
      template: message.template as EmailProviderRequest["template"],
    };
  }
  return {
    from,
    to: [message.to],
    subject: message.subject,
    html: renderTradeOsEmail(message.html),
    text: message.text,
  };
}

/**
 * Invoice/proposal send email. Amounts arrive pre-formatted by the owning
 * service (invoice cent-exact, proposal whole dollars) and any D2
 * unverified/stale label from the send gate is carried verbatim — this
 * layer renders, it never re-prices. No bearer link is included: portal
 * access stays its own issued-token flow, so this email can be forwarded
 * without handing out account access.
 */
function documentMessage(
  kind: DocumentEmailKind,
  input: { to: string; document: EmailDocumentPayload },
): { to: string; subject: string; html: string; text: string } {
  const doc = input.document;
  const noun = kind === "invoice_sent" ? "invoice" : "proposal";
  const subject = `${doc.companyName}: ${doc.documentLabel} for ${doc.projectName}`;
  const lines = doc.lines ?? [];
  const omitted = doc.omittedLineCount ?? 0;
  const htmlLines = lines.map(
    (line) =>
      "<li>" + escapeHtml(line.description) + " — " + escapeHtml(line.amountLabel) +
      (line.label ? " (" + escapeHtml(line.label) + ")" : "") + "</li>",
  );
  if (omitted > 0) htmlLines.push("<li>…and " + omitted + " more line" + (omitted === 1 ? "" : "s") + " in the full document.</li>");
  const textLines = lines.map(
    (line) => "- " + line.description + " — " + line.amountLabel + (line.label ? " (" + line.label + ")" : ""),
  );
  if (omitted > 0) textLines.push("- …and " + omitted + " more line" + (omitted === 1 ? "" : "s") + " in the full document.");
  return {
    to: input.to,
    subject,
    html: [
      "<p>" + escapeHtml(doc.companyName) + " sent you " + escapeHtml(doc.documentLabel) +
        " for <strong>" + escapeHtml(doc.projectName) + "</strong>.</p>",
      "<p><strong>Total: " + escapeHtml(doc.amountLabel) + "</strong>" +
        (doc.totalLabel ? " (" + escapeHtml(doc.totalLabel) + ")" : "") + "</p>",
      ...(doc.dueDateLabel ? ["<p>Due: " + escapeHtml(doc.dueDateLabel) + "</p>"] : []),
      ...(htmlLines.length > 0 ? ["<ul>" + htmlLines.join("") + "</ul>"] : []),
      "<p>Reply to " + escapeHtml(doc.companyName) + " if you have questions about this " + noun + ".</p>",
    ].join(""),
    text: [
      doc.companyName + " sent you " + doc.documentLabel + " for " + doc.projectName + ".",
      "Total: " + doc.amountLabel + (doc.totalLabel ? " (" + doc.totalLabel + ")" : ""),
      ...(doc.dueDateLabel ? ["Due: " + doc.dueDateLabel] : []),
      ...(textLines.length > 0 ? [textLines.join("\n")] : []),
      "Reply to " + doc.companyName + " if you have questions about this " + noun + ".",
    ].join("\n\n"),
  };
}

/**
 * Freeze the exact provider request for a document-send outbox row.
 * Document mail is always inline (no published dashboard template exists
 * for it, and template mode must never silently drop amounts or labels).
 * Returns null when sender configuration is incomplete; the dispatcher
 * freezes before the first send instead.
 */
export function buildDocumentEmailProviderRequest(
  kind: DocumentEmailKind,
  input: { to: string; document: EmailDocumentPayload },
  env: NodeJS.ProcessEnv = process.env,
): EmailProviderRequest | null {
  const from = env.EMAIL_FROM?.trim();
  if (!from) return null;
  const message = documentMessage(kind, input);
  return {
    from,
    to: [message.to],
    subject: message.subject,
    html: renderTradeOsEmail(message.html),
    text: message.text,
  };
}

/**
 * Send a previously frozen provider request byte-identically under the
 * original Idempotency-Key. Only the API key comes from current
 * configuration; sender, links, and body are the frozen representation.
 */
export async function sendEmailProviderRequest(
  request: EmailProviderRequest,
  idempotencyKey: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<EmailSendResult> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    if (env.NODE_ENV === "production") {
      throw new Error("Transactional email is not configured");
    }
    logWarn("email.delivery_skipped", { missing: ["RESEND_API_KEY"] });
    return { sent: false, skipped: true };
  }
  return postToResend(request, idempotencyKey, apiKey);
}

async function postToResend(body: unknown, idempotencyKey: string, apiKey: string): Promise<EmailSendResult> {
  const response = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(RESEND_SEND_TIMEOUT_MS),
  });

  if (!response.ok) {
    // Retain only the allowlisted provider error code (idempotency
    // conflict classification); the raw provider body is never persisted
    // or logged.
    let providerCode: unknown;
    try {
      const errorBody = (await response.json()) as { name?: unknown; code?: unknown };
      providerCode = errorBody?.name ?? errorBody?.code;
    } catch {
      providerCode = undefined;
    }
    throw new EmailProviderError(response.status, providerCode);
  }

  const payload = (await response.json()) as ResendSendResponse;
  return {
    sent: true,
    ...(typeof payload.id === "string" ? { providerMessageId: payload.id } : {}),
  };
}

export class EmailService {
  async sendPasswordReset(input: PasswordResetEmailInput): Promise<EmailSendResult> {
    return this.send(passwordResetMessage(input, process.env));
  }

  async sendTeamInvite(input: TeamInviteEmailInput): Promise<EmailSendResult> {
    return this.send(teamInviteMessage(input, process.env));
  }

  async sendCustomerPortalAccess(input: CustomerPortalAccessEmailInput): Promise<EmailSendResult> {
    return this.send(customerPortalAccessMessage(input, process.env));
  }

  async sendAthenaAlert(input: AthenaAlertEmailInput): Promise<EmailSendResult> {
    const firing = input.status === "active";
    const overviewUrl = buildAppUrl("/athena");
    // The anchor is the full timestamp that identifies this notification,
    // not just its calendar date: an alert that fires, resolves, and fires
    // again on the same day is a distinct notification from its first
    // firing (different firstSeenAt), so it must not share an idempotency
    // key with it. A re-run over the same applied row produces the identical
    // key, so Resend dedupes the repeat instead of sending twice.
    const anchor = firing ? input.firstSeenAt : (input.resolvedAt ?? input.lastSeenAt);
    const subject = input.test
      ? "[TradeOS Athena] TEST: test alert (staging delivery proof — no action needed)"
      : firing
        ? `[TradeOS Athena] FIRING: ${input.ruleId} (${input.severity})`
        : `[TradeOS Athena] RESOLVED: ${input.ruleId}`;
    const headline = input.test
      ? "This is a TEST Athena alert proving staging email delivery. No alert is firing and no action is needed."
      : firing
        ? "An Athena alert is firing for your TradeOS workspace."
        : "An Athena alert has resolved for your TradeOS workspace.";

    return this.send({
      to: input.to,
      template: {
        id: "tradeos-athena-alert",
        variables: {
          ORG_ID: input.orgId,
          RULE_ID: input.ruleId,
          DEDUPE_KEY: input.dedupeKey,
          SEVERITY: input.severity,
          STATUS: input.status,
          SUMMARY: input.summary,
          FIRST_SEEN_AT: input.firstSeenAt,
          LAST_SEEN_AT: input.lastSeenAt,
          RESOLVED_AT: input.resolvedAt ?? "",
          OVERVIEW_URL: overviewUrl,
        },
      },
      subject,
      html: [
        "<p>" + escapeHtml(headline) + "</p>",
        "<p><strong>Rule:</strong> " + escapeHtml(input.ruleId) + "</p>",
        "<p><strong>Severity:</strong> " + escapeHtml(input.severity) + "</p>",
        "<p><strong>Summary:</strong> " + escapeHtml(input.summary) + "</p>",
        "<p><strong>Organization:</strong> " + escapeHtml(input.orgId) + "</p>",
        "<p><strong>First seen:</strong> " + escapeHtml(input.firstSeenAt) + "</p>",
        "<p><strong>Last seen:</strong> " + escapeHtml(input.lastSeenAt) + "</p>",
        ...(input.resolvedAt ? ["<p><strong>Resolved:</strong> " + escapeHtml(input.resolvedAt) + "</p>"] : []),
        "<p><a href=\"" + escapeHtml(overviewUrl) + "\">Open the Athena overview</a> to trace this alert.</p>",
      ].join(""),
      text: [
        headline,
        "Rule: " + input.ruleId,
        "Severity: " + input.severity,
        "Summary: " + input.summary,
        "Organization: " + input.orgId,
        "First seen: " + input.firstSeenAt,
        "Last seen: " + input.lastSeenAt,
        ...(input.resolvedAt ? ["Resolved: " + input.resolvedAt] : []),
        "Open the Athena overview: " + overviewUrl,
      ].join("\n\n"),
      forceInline: input.test === true,
      idempotencyKey: "athena-alert-" + digest(input.orgId + "|" + input.dedupeKey + "|" + input.status + "|" + anchor),
    });
  }

  private async send(message: EmailMessage): Promise<EmailSendResult> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.EMAIL_FROM?.trim();
    const baseUrl = process.env.APP_BASE_URL?.trim();
    const missing = [
      !apiKey ? "RESEND_API_KEY" : null,
      !from ? "EMAIL_FROM" : null,
      !baseUrl ? "APP_BASE_URL" : null,
    ].filter((name): name is string => name !== null);

    if (missing.length > 0) {
      if (process.env.NODE_ENV === "production") {
        throw new Error("Transactional email is not configured");
      }
      logWarn("email.delivery_skipped", { missing });
      return { sent: false, skipped: true };
    }

    if (!baseUrl) {
      throw new Error("APP_BASE_URL is not configured");
    }

    const senderUrl = new URL(baseUrl);
    if (process.env.NODE_ENV === "production" && senderUrl.protocol !== "https:") {
      throw new Error("APP_BASE_URL must use HTTPS in production");
    }

    // Published Resend templates are opt-in. Keep existing HTML/plain-text
    // sends as the default until authenticated staging acceptance is recorded.
    // Never retry a template failure as inline mail: that could send twice.
    return postToResend(
      process.env.RESEND_TEMPLATE_MODE === "dashboard" && !message.forceInline
        ? {
            from,
            to: [message.to],
            template: message.template,
          }
        : {
            from,
            to: [message.to],
            subject: message.subject,
            html: renderTradeOsEmail(message.html),
            text: message.text,
          },
      message.idempotencyKey,
      apiKey as string,
    );
  }
}

export const emailService = new EmailService();

// Bearer links (invite/reset/portal) must never point at an ephemeral
// Vercel deployment hostname: branch previews are deleted when the branch
// merges, so a link minted from a stale preview-scoped APP_BASE_URL dies
// with DEPLOYMENT_NOT_FOUND while the token is still valid (2026-12-24
// incident: Preview APP_BASE_URL still pointed at the merged
// fix/rc-dashboard-api-error preview from 2026-09-01). When the configured
// host is an ephemeral *.vercel.app deployment, substitute the canonical
// stable host for the running environment instead of trusting the value.
const CANONICAL_PRODUCTION_APP_URL = "https://app.404tradeos.com";
const CANONICAL_STAGING_APP_URL =
  "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app";
const STABLE_VERCEL_HOSTS = new Set([
  "tradeos-costbook-web.vercel.app",
  "tradeos-costbook-web-git-staging-billykshowalters.vercel.app",
]);

export function resolveAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const baseUrl = env.APP_BASE_URL?.trim();
  if (!baseUrl) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return baseUrl;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith(".vercel.app") || STABLE_VERCEL_HOSTS.has(host)) {
    return baseUrl;
  }
  const canonical =
    env.VERCEL_ENV === "preview" ? CANONICAL_STAGING_APP_URL : CANONICAL_PRODUCTION_APP_URL;
  logWarn("email.app_base_url_ephemeral_host_replaced", {
    configuredHost: host,
    canonicalHost: new URL(canonical).hostname,
  });
  return canonical;
}

function buildAppUrl(path: string, env: NodeJS.ProcessEnv = process.env): string {
  const baseUrl = resolveAppBaseUrl(env);
  if (!baseUrl) {
    if (env.NODE_ENV === "production") {
      throw new Error("APP_BASE_URL is not configured");
    }
    return "http://localhost:3000" + path;
  }

  const url = new URL(baseUrl);
  const basePath = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  url.pathname = basePath + path;
  url.search = "";
  return url.toString();
}

function buildActionUrl(path: string, token: string, env: NodeJS.ProcessEnv = process.env): string {
  const baseUrl = resolveAppBaseUrl(env);
  if (!baseUrl) {
    if (env.NODE_ENV === "production") {
      throw new Error("APP_BASE_URL is not configured");
    }
    return "http://localhost:3000" + path + "?token=" + encodeURIComponent(token);
  }

  const url = new URL(baseUrl);
  const basePath = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  url.pathname = basePath + path;
  url.search = "";
  url.searchParams.set("token", token);
  return url.toString();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
