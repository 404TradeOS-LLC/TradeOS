"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getSessionToken, setLocalSession } from "@/lib/session";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";

/**
 * TOTP server actions (dark-flagged backend). The enrollment secret and
 * recovery codes pass through exactly once in the action result and are
 * never stored server-side, logged, or put in a cookie. The local-login
 * challenge token rides a short-lived httpOnly cookie only.
 */

const MFA_CHALLENGE_COOKIE = "tradeos_mfa_challenge";

export interface TotpStatus {
  enabled: boolean;
  enrollmentEnabled: boolean;
  enrolledAt: string | null;
  recoveryCodesRemaining: number | null;
  policy: "optional" | "required_privileged" | "required_all";
  policyRequired: boolean;
  graceEndsAt: string | null;
  sessionVerified: boolean;
}

export async function setMfaChallengeCookie(challengeToken: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(MFA_CHALLENGE_COOKIE, challengeToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 5 * 60,
  });
}

async function requireToken(): Promise<string> {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  return token;
}

export async function getTotpStatusAction(): Promise<TotpStatus | null> {
  const token = await getSessionToken();
  if (!token) return null;
  try {
    return await apiFetch<TotpStatus>("/api/v1/account/2fa", { token, cache: "no-store" });
  } catch (err) {
    logActionError(err, { action: "getTotpStatusAction" });
    return null;
  }
}

export type TotpActionResult =
  | { error: string }
  | { otpauthUri: string; manualKey: string; expiresAt: string }
  | { recoveryCodes: string[] }
  | { enabled: boolean };

async function callTotp(path: string, method: string, body: unknown): Promise<TotpActionResult> {
  const token = await requireToken();
  try {
    return await apiFetch<TotpActionResult>(path, {
      method,
      token,
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch (err) {
    return {
      error: actionErrorMessage(err, { action: `totp:${path}` }, { fallbackMessage: "Something went wrong. Please try again." }),
    };
  }
}

export async function startEnrollmentAction(password: string): Promise<TotpActionResult> {
  return callTotp("/api/v1/account/2fa/enroll/start", "POST", { password });
}

export async function confirmEnrollmentAction(code: string): Promise<TotpActionResult> {
  const token = await requireToken();
  try {
    const result = await apiFetch<{
      recoveryCodes?: string[];
      // Local-plane confirms return a fresh verified session: confirming
      // revokes the old refresh chain and the pre-enrollment JWT carries
      // no MFA proof, so without installing this the user is stranded
      // behind mfa_required. Installed as httpOnly cookies here and
      // never returned to the client component.
      session?: { token: string; refreshToken: string };
    }>("/api/v1/account/2fa/enroll/confirm", {
      method: "POST",
      token,
      body: JSON.stringify({ code }),
      cache: "no-store",
    });
    if (result.session) {
      await setLocalSession(result.session.token, result.session.refreshToken);
    }
    return { recoveryCodes: result.recoveryCodes ?? [] };
  } catch (err) {
    return {
      error: actionErrorMessage(err, { action: "totp:confirmEnrollment" }, { fallbackMessage: "Something went wrong. Please try again." }),
    };
  }
}

export async function startReplaceAction(password: string, code: string): Promise<TotpActionResult> {
  return callTotp("/api/v1/account/2fa/replace/start", "POST", { password, code });
}

export async function disableTotpAction(password: string, code: string): Promise<TotpActionResult> {
  return callTotp("/api/v1/account/2fa/disable", "POST", { password, code });
}

export async function regenerateRecoveryCodesAction(password: string, code: string): Promise<TotpActionResult> {
  return callTotp("/api/v1/account/2fa/recovery-codes/regenerate", "POST", { password, code });
}

export async function setOrgMfaPolicyAction(
  policy: TotpStatus["policy"],
  graceDays: number,
  password: string,
  code: string,
): Promise<TotpActionResult> {
  return callTotp("/api/v1/account/2fa/policy", "PUT", {
    policy,
    graceDays,
    password,
    code: code || undefined,
  });
}

/**
 * Verify-page submit. Local plane: exchange the challenge cookie + code
 * for a session. Supabase plane: bind proof to the current session.
 */
export async function verifyChallengeAction(code: string): Promise<{ error?: string }> {
  const cookieStore = await cookies();
  const challengeToken = cookieStore.get(MFA_CHALLENGE_COOKIE)?.value;
  if (challengeToken) {
    try {
      const session = await apiFetch<{ token: string; refreshToken: string }>("/api/v1/auth/login/totp", {
        method: "POST",
        body: JSON.stringify({ challengeToken, code }),
        cache: "no-store",
      });
      cookieStore.delete(MFA_CHALLENGE_COOKIE);
      await setLocalSession(session.token, session.refreshToken);
    } catch (err) {
      return {
        error: actionErrorMessage(err, { action: "totp:loginTotp" }, { fallbackMessage: "Invalid code. Please try again." }),
      };
    }
    redirect("/dashboard");
  }
  const token = await requireToken();
  try {
    await apiFetch("/api/v1/account/2fa/challenge/verify", {
      method: "POST",
      token,
      body: JSON.stringify({ code }),
      cache: "no-store",
    });
  } catch (err) {
    return {
      error: actionErrorMessage(err, { action: "totp:challengeVerify" }, { fallbackMessage: "Invalid code. Please try again." }),
    };
  }
  redirect("/dashboard");
}
