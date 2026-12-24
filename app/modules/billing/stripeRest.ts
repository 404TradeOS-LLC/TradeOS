import crypto from "node:crypto";
import { ApiError } from "../../backend/middleware/errorHandler";
import { requireStripeSecretKey, requireStripeWebhookSecret } from "./config";
import type { StripeEventEnvelope } from "./types";

const STRIPE_API_BASE = "https://api.stripe.com/v1";
const STRIPE_API_VERSION = "2026-07-29.dahlia";
const WEBHOOK_TOLERANCE_SECONDS = 300;
const STRIPE_REQUEST_TIMEOUT_MS = 10_000;

export type StripeFormValue = string | number | boolean | null | undefined | StripeFormValue[] | { [key: string]: StripeFormValue };

function appendForm(params: URLSearchParams, key: string, value: StripeFormValue): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => appendForm(params, `${key}[${index}]`, item));
    return;
  }
  if (typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) {
      appendForm(params, key ? `${key}[${childKey}]` : childKey, childValue);
    }
    return;
  }
  params.append(key, String(value));
}

function encodeForm(body: Record<string, StripeFormValue>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) appendForm(params, key, value);
  return params;
}

export async function stripeRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: Record<string, StripeFormValue>;
    idempotencyKey?: string;
    /** S103 Connect: explicit key override (test-mode fenced by caller). */
    secretKey?: string;
    /** S103 Connect direct charges: act on the connected account. */
    stripeAccount?: string;
  } = {}
): Promise<T> {
  const method = options.method ?? "GET";
  let response: Response;
  try {
    response = await fetch(`${STRIPE_API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${options.secretKey ?? requireStripeSecretKey()}`,
        "Stripe-Version": STRIPE_API_VERSION,
        ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        ...(options.stripeAccount ? { "Stripe-Account": options.stripeAccount } : {}),
      },
      body: method === "POST" && options.body ? encodeForm(options.body) : undefined,
      signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new ApiError(504, "Stripe request timed out");
    }
    throw new ApiError(502, "Stripe request failed");
  }

  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    let message = "Stripe request failed";
    if (payload && typeof payload === "object") {
      const stripeError = (payload as { error?: unknown }).error;
      if (stripeError && typeof stripeError === "object") {
        const candidate = (stripeError as { message?: unknown }).message;
        if (typeof candidate === "string" && candidate.trim()) message = candidate;
      }
    }
    throw new ApiError(502, message);
  }
  if (payload === null || payload === undefined) throw new ApiError(502, "Stripe returned an empty response");
  return payload as T;
}

function safeEqualHex(left: string, right: string): boolean {
  if (!/^[a-f0-9]+$/i.test(left) || !/^[a-f0-9]+$/i.test(right)) return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyStripeWebhook(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string = requireStripeWebhookSecret(),
): StripeEventEnvelope {
  if (!signatureHeader) throw new ApiError(400, "Missing Stripe-Signature header");

  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(",")) {
    const [key, value] = part.split("=", 2);
    if (key === "t") timestamp = Number(value);
    if (key === "v1" && value) signatures.push(value);
  }

  if (!timestamp || signatures.length === 0) throw new ApiError(400, "Invalid Stripe-Signature header");
  const age = Math.abs(Math.floor(Date.now() / 1000) - timestamp);
  if (age > WEBHOOK_TOLERANCE_SECONDS) throw new ApiError(400, "Expired Stripe webhook signature");

  const signedPayload = `${timestamp}.${rawBody.toString("utf8")}`;
  const expected = crypto.createHmac("sha256", webhookSecret).update(signedPayload).digest("hex");
  if (!signatures.some((signature) => safeEqualHex(signature, expected))) {
    throw new ApiError(400, "Invalid Stripe webhook signature");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new ApiError(400, "Invalid Stripe webhook payload");
  }

  const event = parsed as { id?: unknown; type?: unknown; created?: unknown; data?: unknown };
  const data = event.data;
  const object = data && typeof data === "object" ? (data as { object?: unknown }).object : null;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof event.id !== "string" ||
    typeof event.type !== "string" ||
    (event.created !== undefined && (typeof event.created !== "number" || !Number.isFinite(event.created))) ||
    !object ||
    typeof object !== "object"
  ) {
    throw new ApiError(400, "Invalid Stripe event envelope");
  }
  return parsed as StripeEventEnvelope;
}
