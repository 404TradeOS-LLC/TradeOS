import { randomBytes } from "node:crypto";
import {
  sealEmailOutboxPayload,
  unsealEmailOutboxPayload,
  EmailOutboxSealingError,
  type EmailDocumentPayload,
} from "../modules/email/outbox";
import {
  dispatchEmailOutbox,
  type ClaimedEmailOutboxRow,
  type EmailOutboxSender,
  type EmailOutboxStore,
} from "../modules/email/outboxDispatcher";
import {
  buildDocumentEmailProviderRequest,
  documentProviderIdempotencyKeyFor,
} from "../modules/email/service";
import { hashRecipientAddress } from "../modules/email/deliveryJournal";
import { capDocumentEmailLines } from "../modules/email/documentDelivery";

// Test-only sealing key generated in the test environment. Never a real
// staging/production value.
const env = {
  EMAIL_OUTBOX_SEALING_KEY: randomBytes(32).toString("base64"),
  RESEND_API_KEY: "re_test_only",
  EMAIL_FROM: "TradeOS <hello@example.com>",
  APP_BASE_URL: "https://example.com",
  // Template mode must never swallow document mail: it has no dashboard
  // template and amounts/labels must render inline.
  RESEND_TEMPLATE_MODE: "dashboard",
} as NodeJS.ProcessEnv;

const invoiceDocument: EmailDocumentPayload = {
  companyName: "Acme <Builders> & Sons",
  projectName: "Kitchen remodel",
  documentLabel: "Invoice #3",
  amountLabel: "$970.00",
  dueDateLabel: "January 15, 2027",
  lines: [{ description: "Labor", amountLabel: "$700.00" }],
  omittedLineCount: 0,
};

const proposalDocument: EmailDocumentPayload = {
  companyName: "Acme Builders",
  projectName: "Kitchen remodel",
  documentLabel: "a proposal",
  amountLabel: "$12,500",
  totalLabel: "unverified — reference data, confirm before quoting",
  lines: [
    {
      description: "Cabinets",
      amountLabel: "$8,000",
      label: "unverified — reference data, confirm before quoting",
    },
  ],
  omittedLineCount: 2,
};

describe("document email provider request (Lane 1)", () => {
  it("renders invoice mail inline with cent-exact total, due date, and escaped names", () => {
    const request = buildDocumentEmailProviderRequest(
      "invoice_sent",
      { to: "customer@example.com", document: invoiceDocument },
      env,
    );
    expect(request).not.toBeNull();
    expect(request?.template).toBeUndefined();
    expect(request?.subject).toBe("Acme <Builders> & Sons: Invoice #3 for Kitchen remodel");
    expect(request?.text).toContain("Total: $970.00");
    expect(request?.text).toContain("Due: January 15, 2027");
    expect(request?.text).toContain("- Labor — $700.00");
    expect(request?.html).toContain("Acme &lt;Builders&gt; &amp; Sons");
    expect(request?.html).not.toContain("<Builders>");
  });

  it("carries the D2 unverified label verbatim on proposal total and lines", () => {
    const request = buildDocumentEmailProviderRequest(
      "proposal_sent",
      { to: "customer@example.com", document: proposalDocument },
      env,
    );
    expect(request?.text).toContain(
      "Total: $12,500 (unverified — reference data, confirm before quoting)",
    );
    expect(request?.text).toContain(
      "- Cabinets — $8,000 (unverified — reference data, confirm before quoting)",
    );
    expect(request?.text).toContain("…and 2 more lines in the full document.");
  });

  it("returns null without sender configuration so dispatch freezes later", () => {
    expect(
      buildDocumentEmailProviderRequest(
        "invoice_sent",
        { to: "customer@example.com", document: invoiceDocument },
        {} as NodeJS.ProcessEnv,
      ),
    ).toBeNull();
  });

  it("derives a stable idempotency key per send transition", () => {
    const seed = "org-1|invoice-1|2026-12-23T19:23:00.000Z";
    expect(documentProviderIdempotencyKeyFor("invoice_sent", seed)).toBe(
      documentProviderIdempotencyKeyFor("invoice_sent", seed),
    );
    expect(documentProviderIdempotencyKeyFor("invoice_sent", seed)).toMatch(/^invoice-sent-[0-9a-f]{64}$/);
    expect(documentProviderIdempotencyKeyFor("proposal_sent", seed)).toMatch(/^proposal-sent-[0-9a-f]{64}$/);
    expect(documentProviderIdempotencyKeyFor("invoice_sent", seed)).not.toBe(
      documentProviderIdempotencyKeyFor("invoice_sent", "org-1|invoice-1|2026-12-24T19:23:00.000Z"),
    );
  });

  it("caps lines at 20 and truncates descriptions for the sealed payload bound", () => {
    const lines = Array.from({ length: 25 }, (_, index) => ({
      description: `Line ${index} ${"x".repeat(300)}`,
      amountLabel: "$1.00",
    }));
    const capped = capDocumentEmailLines(lines);
    expect(capped.lines).toHaveLength(20);
    expect(capped.omittedLineCount).toBe(5);
    expect(capped.lines[0].description.length).toBeLessThanOrEqual(200);
  });
});

describe("document outbox payload sealing (Lane 1)", () => {
  it("seals and unseals a document payload with no recipient plaintext at rest", () => {
    const dedupeKey = documentProviderIdempotencyKeyFor("invoice_sent", "org-1|invoice-1|t");
    const payload = { to: "customer@example.com", document: invoiceDocument };
    const sealed = sealEmailOutboxPayload("invoice_sent", dedupeKey, payload, env);
    expect(sealed.sealedPayload).not.toContain("customer@example.com");
    expect(sealed.sealedPayload).not.toContain("Kitchen remodel");
    expect(unsealEmailOutboxPayload("invoice_sent", dedupeKey, sealed.sealedPayload, sealed.sealKeyId, env)).toEqual(payload);
  });

  it("rejects cross-shaped payloads: bearer material on document kinds and vice versa", () => {
    const dedupeKey = documentProviderIdempotencyKeyFor("invoice_sent", "org-1|invoice-1|t");
    const withToken = sealEmailOutboxPayload(
      "invoice_sent",
      dedupeKey,
      { to: "customer@example.com", document: invoiceDocument, token: "raw", expiresAt: new Date().toISOString() },
      env,
    );
    expect(() =>
      unsealEmailOutboxPayload("invoice_sent", dedupeKey, withToken.sealedPayload, withToken.sealKeyId, env),
    ).toThrow(EmailOutboxSealingError);

    const bearerWithDocument = sealEmailOutboxPayload(
      "password_reset",
      "k",
      { to: "customer@example.com", document: invoiceDocument },
      env,
    );
    expect(() =>
      unsealEmailOutboxPayload("password_reset", "k", bearerWithDocument.sealedPayload, bearerWithDocument.sealKeyId, env),
    ).toThrow(EmailOutboxSealingError);
  });
});

function fakeStore(rows: ClaimedEmailOutboxRow[]) {
  const store: EmailOutboxStore & {
    complete: jest.Mock;
    fail: jest.Mock;
    claimDue: jest.Mock;
    release: jest.Mock;
    updateSealedPayload: jest.Mock;
  } = {
    claimDue: jest.fn(async () => rows),
    complete: jest.fn(async () => true),
    fail: jest.fn(async (input: { retryable: boolean }) => (input.retryable ? "pending" : "dead_letter")),
    release: jest.fn(async () => true),
    updateSealedPayload: jest.fn(async () => true),
  };
  return store;
}

describe("document outbox dispatch (Lane 1)", () => {
  it("freezes an unfrozen document request before first send and completes with journal inputs", async () => {
    const dedupeKey = documentProviderIdempotencyKeyFor("proposal_sent", "org-1|proposal-1|t");
    const sealed = sealEmailOutboxPayload(
      "proposal_sent",
      dedupeKey,
      { to: "customer@example.com", document: proposalDocument },
      env,
    );
    const row: ClaimedEmailOutboxRow = {
      id: "10000000-0000-0000-0000-0000000000bb",
      kind: "proposal_sent",
      orgId: "10000000-0000-0000-0000-000000000001",
      dedupeKey,
      providerIdempotencyKey: dedupeKey,
      recipientDigest: hashRecipientAddress("customer@example.com"),
      sealedPayload: sealed.sealedPayload,
      sealKeyId: sealed.sealKeyId,
      attempts: 1,
      claimedAt: new Date().toISOString(),
      firstAttemptAt: new Date().toISOString(),
    };
    const store = fakeStore([row]);
    const sender: EmailOutboxSender = { send: jest.fn(async () => ({ sent: true, providerMessageId: "re_doc" })) };
    const summary = await dispatchEmailOutbox({ store, sender, env });
    expect(summary).toEqual(expect.objectContaining({ claimed: 1, sent: 1, deadLettered: 0 }));
    expect(store.updateSealedPayload).toHaveBeenCalledTimes(1);
    const sentPayload = (sender.send as jest.Mock).mock.calls[0][1];
    expect(sentPayload.providerRequest.subject).toContain("a proposal for Kitchen remodel");
    expect(sentPayload.providerRequest.text).toContain("unverified — reference data, confirm before quoting");
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        providerMessageId: "re_doc",
        kind: "proposal_sent",
        orgId: "10000000-0000-0000-0000-000000000001",
        recipientDigest: hashRecipientAddress("customer@example.com"),
      }),
    );
    expect(store.fail).not.toHaveBeenCalled();
  });
});
