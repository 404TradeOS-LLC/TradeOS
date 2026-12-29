"use client";

import { useEffect } from "react";
import { clearPaymentIdempotencyKey, getIdempotencyKeyStorage } from "@/lib/payment-idempotency";

// Tier-1 item 4: retires the confirmed record-payment attempt key when
// the success landing no longer renders the form (the payment paid the
// invoice in full, so there is no next payment to rotate to). Rendered
// only on the `?paymentRecorded=1&key=…` landing; storage is removed
// only when its current value still matches the confirmed key, so
// revisiting an older landing URL after a newer attempt started cannot
// delete the newer attempt's key. When the form is still rendered
// (partial payment), the form's own resolve rotates the key instead.
export function ClearPaymentAttemptKey({
  invoiceId,
  confirmedKey,
}: {
  invoiceId: string;
  confirmedKey?: string | null;
}) {
  useEffect(() => {
    clearPaymentIdempotencyKey(invoiceId, getIdempotencyKeyStorage(), confirmedKey ?? null);
  }, [invoiceId, confirmedKey]);
  return null;
}
