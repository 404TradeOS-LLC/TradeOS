"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  confirmEnrollmentAction,
  disableTotpAction,
  regenerateRecoveryCodesAction,
  setOrgMfaPolicyAction,
  startEnrollmentAction,
  startReplaceAction,
  type TotpStatus,
} from "@/app/actions/totp";

/**
 * Settings → Security: two-factor enrollment/management.
 * The QR is rendered client-side from the one-time otpauth URI; the secret
 * never goes to a third-party QR service. Recovery codes are shown exactly
 * once, gated by an "I saved these" checkbox, with a client-side download.
 */
export function TotpSecurity({ initialStatus }: { initialStatus: TotpStatus | null }) {
  const [status, setStatus] = useState(initialStatus);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<{ otpauthUri: string; manualKey: string } | null>(null);
  const [qr, setQr] = useState<{ uri: string; dataUrl: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [savedCodes, setSavedCodes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [policy, setPolicy] = useState<TotpStatus["policy"]>(initialStatus?.policy ?? "optional");
  const [graceDays, setGraceDays] = useState(14);

  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    QRCode.toDataURL(pending.otpauthUri, { width: 220, margin: 1 })
      .then((url) => {
        if (!cancelled) setQr({ uri: pending.otpauthUri, dataUrl: url });
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pending]);

  async function run(fn: () => Promise<unknown>, after?: (result: never) => void) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = (await fn()) as { error?: string };
      if (result && typeof result === "object" && "error" in result && result.error) {
        setError(result.error);
        return;
      }
      after?.(result as never);
    } finally {
      setBusy(false);
    }
  }

  if (!status) {
    return <p className="text-sm text-muted-foreground">Two-factor status is unavailable right now.</p>;
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-base font-semibold text-foreground">Two-factor authentication</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {status.enabled
            ? `Enabled${status.enrolledAt ? ` since ${new Date(status.enrolledAt).toLocaleDateString()}` : ""}. ${status.recoveryCodesRemaining ?? 0} recovery codes remaining.`
            : "Add an authenticator app as a second factor. Email password reset never removes it — keep your recovery codes somewhere safe and offline."}
        </p>
        {status.enabled && (status.recoveryCodesRemaining ?? 0) <= 2 ? (
          <p role="alert" className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Only {status.recoveryCodesRemaining} recovery codes remain. Regenerate a fresh set.
          </p>
        ) : null}
        {status.policyRequired ? (
          <p role="alert" className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Your organization requires two-factor authentication. Enroll to keep access.
          </p>
        ) : status.graceEndsAt && !status.enabled ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Your organization will require enrollment by {new Date(status.graceEndsAt).toLocaleDateString()}.
          </p>
        ) : null}
        {!status.enrollmentEnabled && !status.enabled ? (
          <p className="mt-2 text-sm text-muted-foreground">Enrollment is not enabled yet.</p>
        ) : null}
      </section>

      {error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? <p className="rounded-lg bg-muted px-3 py-2 text-sm text-foreground">{notice}</p> : null}

      {recoveryCodes ? (
        <section className="rounded-xl border border-border bg-card p-5">
          <h3 className="font-semibold text-foreground">Save your recovery codes</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Shown once. Each code works once if you lose your authenticator. Store them offline — a
            password reset will not remove two-factor authentication.
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-2 font-mono text-sm text-foreground">
            {recoveryCodes.map((recoveryCode) => (
              <li key={recoveryCode} className="rounded bg-muted px-2 py-1 text-center">
                {recoveryCode}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-lg border border-border px-3 py-2 text-sm font-medium"
              onClick={() => {
                const blob = new Blob([recoveryCodes.join("\n") + "\n"], { type: "text/plain" });
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement("a");
                anchor.href = url;
                anchor.download = "tradeos-recovery-codes.txt";
                anchor.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download codes
            </button>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={savedCodes} onChange={(e) => setSavedCodes(e.target.checked)} />
              I saved these codes
            </label>
            <button
              type="button"
              disabled={!savedCodes}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              onClick={() => {
                setRecoveryCodes(null);
                setSavedCodes(false);
                setStatus((prev) => (prev ? { ...prev, enabled: true, recoveryCodesRemaining: 10 } : prev));
              }}
            >
              Done
            </button>
          </div>
        </section>
      ) : pending ? (
        <section className="rounded-xl border border-border bg-card p-5">
          <h3 className="font-semibold text-foreground">Scan with your authenticator app</h3>
          {qr && qr.uri === pending.otpauthUri ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr.dataUrl} alt="Two-factor enrollment QR code" className="mt-3 rounded-lg bg-white p-2" width={220} height={220} />
          ) : null}
          <p className="mt-3 text-sm text-muted-foreground">
            Or enter this key manually. Anyone with this key can generate your codes — do not screenshot
            it into shared albums.
          </p>
          <p className="mt-1 break-all font-mono text-sm text-foreground">{pending.manualKey}</p>
          <label className="mt-4 block text-sm font-medium text-foreground">
            6-digit code
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="mt-1 w-full max-w-xs rounded-lg border border-border bg-background px-3 py-2 text-foreground"
            />
          </label>
          <button
            type="button"
            disabled={busy || code.trim().length < 6}
            className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            onClick={() =>
              run(
                () => confirmEnrollmentAction(code.trim()),
                (result: { recoveryCodes?: string[] }) => {
                  setPending(null);
                  setCode("");
                  setPassword("");
                  if (result.recoveryCodes) setRecoveryCodes(result.recoveryCodes);
                },
              )
            }
          >
            Confirm and enable
          </button>
        </section>
      ) : (
        <section className="rounded-xl border border-border bg-card p-5">
          <label className="block text-sm font-medium text-foreground">
            Password (re-entry required)
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className="mt-1 w-full max-w-sm rounded-lg border border-border bg-background px-3 py-2 text-foreground"
            />
          </label>
          {status.enabled ? (
            <>
              <label className="mt-3 block text-sm font-medium text-foreground">
                Current code (authenticator or recovery code)
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoComplete="one-time-code"
                  className="mt-1 w-full max-w-xs rounded-lg border border-border bg-background px-3 py-2 text-foreground"
                />
              </label>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || !password || !code}
                  className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50"
                  onClick={() =>
                    run(
                      () => startReplaceAction(password, code.trim()),
                      (result: { otpauthUri: string; manualKey: string }) => {
                        setPending(result);
                        setCode("");
                      },
                    )
                  }
                >
                  Replace authenticator
                </button>
                <button
                  type="button"
                  disabled={busy || !password || !code}
                  className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50"
                  onClick={() =>
                    run(
                      () => regenerateRecoveryCodesAction(password, code.trim()),
                      (result: { recoveryCodes?: string[] }) => {
                        setCode("");
                        if (result.recoveryCodes) setRecoveryCodes(result.recoveryCodes);
                      },
                    )
                  }
                >
                  Regenerate recovery codes
                </button>
                <button
                  type="button"
                  disabled={busy || !password || !code}
                  className="rounded-lg border border-destructive px-3 py-2 text-sm font-medium text-destructive disabled:opacity-50"
                  onClick={() =>
                    run(
                      () => disableTotpAction(password, code.trim()),
                      () => {
                        setCode("");
                        setPassword("");
                        setStatus((prev) => (prev ? { ...prev, enabled: false, recoveryCodesRemaining: null } : prev));
                        setNotice("Two-factor authentication disabled.");
                      },
                    )
                  }
                >
                  Disable
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              disabled={busy || !password || !status.enrollmentEnabled}
              className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              onClick={() =>
                run(
                  () => startEnrollmentAction(password),
                  (result: { otpauthUri: string; manualKey: string }) => setPending(result),
                )
              }
            >
              Start enrollment
            </button>
          )}
        </section>
      )}

      <section className="rounded-xl border border-border bg-card p-5">
        <h3 className="font-semibold text-foreground">Organization policy</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Owner only. You must be enrolled before requiring it for others. Current: {status.policy}.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-foreground">
            Policy
            <select
              value={policy}
              onChange={(e) => setPolicy(e.target.value as TotpStatus["policy"])}
              className="mt-1 block rounded-lg border border-border bg-background px-3 py-2 text-foreground"
            >
              <option value="optional">Optional</option>
              <option value="required_privileged">Required for owner/admin</option>
              <option value="required_all">Required for everyone</option>
            </select>
          </label>
          <label className="text-sm font-medium text-foreground">
            Grace days
            <input
              type="number"
              min={0}
              max={90}
              value={graceDays}
              onChange={(e) => setGraceDays(Number(e.target.value))}
              className="mt-1 block w-24 rounded-lg border border-border bg-background px-3 py-2 text-foreground"
            />
          </label>
          <button
            type="button"
            disabled={busy || !password}
            className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50"
            onClick={() =>
              run(
                () => setOrgMfaPolicyAction(policy, graceDays, password, code.trim()),
                () => {
                  setStatus((prev) => (prev ? { ...prev, policy } : prev));
                  setNotice("Organization policy updated.");
                },
              )
            }
          >
            Save policy
          </button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Uses the password (and current code, when enrolled) entered above.
        </p>
      </section>
    </div>
  );
}
