"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiFetch, ApiClientError, selectWorkspace } from "@/lib/api";
import { clearLocalSessionCookies, clearSessionCookie, getSessionToken, setLocalSession } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { actionErrorMessage, logActionError } from "@/lib/action-errors";
import { setMfaChallengeCookie, type TotpStatus } from "@/app/actions/totp";

export type AuthActionState = { error?: string; success?: string; recoveryError?: boolean } | undefined;

interface LocalAuthSession {
  token: string;
  refreshToken: string;
}

interface LocalMfaChallenge {
  mfaRequired: true;
  challengeToken: string;
  expiresAt: string;
}

type LocalLoginResult = LocalAuthSession | LocalMfaChallenge;

function isMfaChallenge(result: LocalLoginResult): result is LocalMfaChallenge {
  return "mfaRequired" in result && result.mfaRequired === true;
}

// Falls back to localhost for local dev. In Preview/Production this must be
// set to this deployment's real origin (e.g. https://app.404tradeos.com) —
// it's passed to Supabase as emailRedirectTo below, and Supabase only
// honors it if the same URL is also added to the project's Auth > URL
// Configuration > Redirect URLs allowlist in the Supabase dashboard.
const APP_URL = process.env.NEXT_PUBLIC_APP_URL?.trim();

// The recovery link target is the bare /auth/confirm path on purpose: the
// confirm route defaults its `next` parameter to /reset-password (and only
// allows that path), so a `?next=` query on the redirect URL buys nothing
// and only widens the URL Supabase's redirect allowlist must match exactly.
function recoveryRedirectUrl(): string | null {
  if (!APP_URL) return process.env.NODE_ENV === "development" ? "http://localhost:3000/auth/confirm" : null;

  try {
    const url = new URL(APP_URL);
    if (process.env.NODE_ENV !== "development" && url.protocol !== "https:") return null;
    return url.origin + "/auth/confirm";
    // Parse fallback on deployment configuration (audit logging standard
    // exempt): a malformed APP_URL means recovery is unconfigured, which
    // the caller already surfaces as a configuration error.
    // eslint-disable-next-line tradeos/no-silent-action-error
  } catch {
    return null;
  }
}

export async function signupAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const organizationName = String(formData.get("organizationName") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const fullName = String(formData.get("fullName") ?? "").trim();

  if (!organizationName || !email || !password) {
    return { error: "Company name, email, and password are required." };
  }

  const supabase = await createClient();
  const { error: signupError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${APP_URL}/login`,
      data: {
        full_name: fullName || undefined,
        // Carried in Supabase's own user metadata so it survives the
        // signup -> email confirmation -> first login round trip, where no
        // application state exists yet to remember it. loginAction reads
        // this back to bootstrap the organization on first sign-in.
        organization_name: organizationName,
      },
    },
  });

  if (signupError) return { error: signupError.message };

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    // Email confirmation is on: the account exists, there is just no
    // session yet. This is a success state, not an error — returning it
    // in the error slot rendered it role="alert" in destructive color.
    return {
      success: "Account created. Check your email to confirm your address, then sign in to finish setting up your organization.",
    };
  }

  // Only reached when email confirmation is disabled and signUp() returned
  // a session immediately.
  try {
    await bootstrapOrganization(session.access_token, organizationName, fullName || undefined);
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "signupAction.bootstrapOrganization" }, { fallbackMessage: "Unable to finish account setup." }) };
  }

  redirect("/dashboard");
}

export async function requestPasswordResetAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();

  if (!email) {
    return { error: "Enter the email address for your TradeOS account." };
  }

  const redirectTo = recoveryRedirectUrl();
  if (!redirectTo) {
    return { error: "Password recovery is not configured for this deployment." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo,
  });

  if (error) {
    // Server-side diagnostic only: status and code let operators tell a
    // permanent configuration failure (redirect allowlist, mailer) from a
    // transient one (rate limit) in the logs. Nothing here reaches the
    // client: every message below is account-agnostic, so the response
    // never confirms whether the address has an account.
    const status = (error as { status?: unknown }).status;
    const code = (error as { code?: unknown }).code;
    console.error("resetPasswordForEmail failed:", { status, code, message: error.message });
    if (status === 429 || /rate limit/i.test(error.message)) {
      return { error: "Too many reset requests. Please wait a bit and try again." };
    }
    if (/redirect/i.test(error.message)) {
      return { error: "Password recovery is not configured correctly for this deployment." };
    }
    return { error: "We couldn't process that request. Please try again." };
  }

  return {
    success: "If an account exists for that address, you'll receive a reset link shortly.",
  };
}

export async function resetPasswordAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const token = String(formData.get("token") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (password.length < 8) return { error: "Your password must be at least 8 characters." };
  if (password !== confirmPassword) return { error: "The passwords do not match." };

  if (token) {
    try {
      await apiFetch("/api/v1/auth/password-reset/confirm", {
        method: "POST",
        body: JSON.stringify({ token, password }),
      });
    } catch (err) {
      return { error: actionErrorMessage(err, { action: "resetPasswordAction" }, { fallbackMessage: "Unable to reset your password. Please try again." }) };
    }
  } else {
    const cookieStore = await cookies();
    const recoveryUserId = cookieStore.get("tradeos-recovery")?.value ?? "";
    if (!recoveryUserId) {
      return {
        error: "This reset link is missing or invalid. Request a new link and try again.",
        recoveryError: true,
      };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: sessionError,
    } = await supabase.auth.getUser();
    if (sessionError || !user || user.id !== recoveryUserId) {
      if (sessionError) console.error("Supabase recovery session validation failed during password reset:", sessionError.message);
      return {
        error: "This reset link is missing or invalid. Request a new link and try again.",
        recoveryError: true,
      };
    }

    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      // Server-side diagnostic only. The recovery cookie can be present yet
      // the Supabase session it names still fail here (link consumed a
      // second time in another tab, session expired mid-form, provider
      // error) — never surface error.message to the client.
      console.error("Supabase updateUser failed during password reset:", error.message);
      return {
        error: "Unable to update your password. Request a new link and try again.",
        recoveryError: true,
      };
    }

    cookieStore.delete("tradeos-recovery");

    // Redirect instead of returning a success state: deleting the recovery
    // cookie makes the re-rendered /reset-password page fail its own
    // recovery check, so the "Reset link no longer valid" card replaced
    // the success message even though the password had changed (#925
    // staging evidence, 2026-12-14).
    redirect("/login");
  }

  return { success: "Your password has been updated. You can sign in now." };
}

export async function acceptInviteAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const token = String(formData.get("token") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");
  const fullName = String(formData.get("fullName") ?? "").trim();

  if (!token) return { error: "This invitation link is missing its token." };
  if (password.length < 8) return { error: "Your password must be at least 8 characters." };
  if (password !== confirmPassword) return { error: "The passwords do not match." };

  let session: LocalLoginResult;
  try {
    session = await apiFetch<LocalLoginResult>("/api/v1/auth/invites/accept", {
      method: "POST",
      body: JSON.stringify({ token, password, fullName: fullName || undefined }),
    });
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "acceptInviteAction" }, { fallbackMessage: "Unable to accept this invitation. Please try again." }) };
  }

  if (isMfaChallenge(session)) {
    await setMfaChallengeCookie(session.challengeToken);
    redirect("/login/verify");
  }
  await setLocalSession(session.token, session.refreshToken);
  redirect("/dashboard");
}

// The Supabase client factory throws when the project URL or publishable key
// are missing. Probe the configuration directly so local development (which
// has no Supabase project) can use the backend's local auth contract instead.
function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}

export async function loginAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Email and password are required." };
  }

  // Supabase is the primary sign-in path when it is configured. Local
  // development may run without a Supabase project, where `createClient()`
  // throws: skip straight to the backend's local auth contract instead of
  // crashing the action.
  if (!isSupabaseConfigured()) {
    let localOnlySession: LocalLoginResult;
    try {
      localOnlySession = await apiFetch<LocalLoginResult>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
    } catch (err) {
      // Domain 4xx (bad credentials) stays unlogged; an unexpected backend
      // or transport failure must not read as a wrong password silently.
      logActionError(err, { action: "loginAction.localLogin" });
      return { error: "Email or password is incorrect." };
    }
    if (isMfaChallenge(localOnlySession)) {
      await setMfaChallengeCookie(localOnlySession.challengeToken);
      redirect("/login/verify");
    }
    await setLocalSession(localOnlySession.token, localOnlySession.refreshToken);
    redirect("/dashboard");
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    // Invited/local accounts use the backend's existing local auth contract.
    // Keep Supabase as the primary path for current accounts, then fall back
    // without changing the public error shape.
    let localSession: LocalLoginResult;
    try {
      localSession = await apiFetch<LocalLoginResult>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
    } catch (err) {
      logActionError(err, { action: "loginAction.localFallback" });
      return { error: error.message };
    }
    if (isMfaChallenge(localSession)) {
      await setMfaChallengeCookie(localSession.challengeToken);
      redirect("/login/verify");
    }
    await setLocalSession(localSession.token, localSession.refreshToken);
    redirect("/dashboard");
  }

  const accessToken = data.session?.access_token;
  if (!accessToken) {
    // signInWithPassword() succeeded without an `error`, so this should not
    // happen — but redirecting to /dashboard with no verified token would
    // just produce 401s from every backend call, so fail loudly instead.
    return { error: "Sign-in did not return a session. Please try again." };
  }

  // A successful Supabase login must not coexist with a previous local
  // backend session: local cookies are intentionally preferred by the
  // frontend session helpers.
  await clearLocalSessionCookies();

  // Idempotent server-side (looks up an existing membership before creating
  // anything), so safe to call on every login — this is what actually
  // bootstraps a user who confirmed their email and is now logging in for
  // the first time, since signupAction's own bootstrap call never ran for
  // them (no session existed right after signUp() while email confirmation
  // was pending).
  const metadata = data.session.user.user_metadata as Record<string, unknown> | undefined;
  const organizationName = typeof metadata?.organization_name === "string" ? metadata.organization_name : undefined;
  const fullName = typeof metadata?.full_name === "string" ? metadata.full_name : undefined;

  try {
    await bootstrapOrganization(accessToken, organizationName, fullName);
  } catch (err) {
    if (isOrganizationNameRequiredError(err)) {
      // Authenticated identity with no application membership and no
      // organization_name in Supabase user metadata — a legacy/orphaned
      // account from before this metadata was captured at signup, or any
      // other identity bootstrap genuinely can't self-provision. Route to a
      // secure recovery screen instead of either silently continuing to a
      // dashboard that will 403 on every request (the exact production
      // incident this fixes), or leaving the user stuck with a raw error.
      redirect("/finish-setup");
    }

    // Any other bootstrap failure (transient backend error, network issue,
    // an existing-but-unprovisioned account per bootstrapSupabaseIdentity's
    // 409 case, etc.) must not be silently converted into a broken
    // dashboard visit — surface it here instead, on the login screen, where
    // the user can retry.
    return {
      error: actionErrorMessage(err, { action: "loginAction.bootstrapOrganization" }, { fallbackMessage: "Something went wrong finishing sign-in. Please try again." }),
    };
  }

  // Two-factor gate (UX mirror; the backend enforces it server-side):
  // enrolled + unverified session -> /login/verify; org policy past grace
  // without enrollment -> Settings → Security. A status read failure does
  // not block sign-in here — the backend gate still 403s data routes.
  try {
    const totpStatus = await apiFetch<TotpStatus>("/api/v1/account/2fa", {
      token: accessToken,
      cache: "no-store",
    });
    if (totpStatus.enabled && !totpStatus.sessionVerified) {
      redirect("/login/verify");
    }
    if (totpStatus.policyRequired && !totpStatus.enabled) {
      redirect("/settings/security");
    }
  } catch (err) {
    // redirect() throws a control-flow signal that must propagate.
    if (err && typeof err === "object" && "digest" in err) throw err;
    logActionError(err, { action: "loginAction.totpStatus" });
  }

  redirect("/dashboard");
}

export async function finishSetupAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const organizationName = String(formData.get("organizationName") ?? "").trim();
  if (!organizationName) {
    return { error: "Company name is required." };
  }

  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  // The only legitimate source of identity for this call is the verified
  // Supabase session cookie — never anything the browser could have sent in
  // formData. An unauthenticated caller (no session, or a session that
  // fails re-verification) is redirected to /login rather than allowed to
  // provision anything.
  if (!session?.access_token) {
    redirect("/login");
  }

  const metadata = session.user.user_metadata as Record<string, unknown> | undefined;
  const fullName = typeof metadata?.full_name === "string" ? metadata.full_name : undefined;

  try {
    // Same idempotent endpoint loginAction uses: an already-provisioned
    // identity that lands here (e.g. a stale tab, or resubmitting after a
    // transient failure) safely no-ops and returns its existing
    // organization rather than creating a second one.
    await bootstrapOrganization(session.access_token, organizationName, fullName);
  } catch (err) {
    return { error: actionErrorMessage(err, { action: "finishSetupAction" }, { fallbackMessage: "Unable to finish account setup. Please try again." }) };
  }

  redirect("/dashboard");
}

export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}

// Activates one of the caller's workspaces: the backend validates an
// active membership in the requested org and returns a fresh session
// whose token carries that org, then the new tokens replace the current
// local session cookies. The caller refreshes the page so every server
// component re-resolves in the selected workspace. The requested org is
// never trusted on its own — the backend 403s without a membership.
export async function switchWorkspaceAction(orgId: string): Promise<{ error?: string; switchedTo?: string }> {
  if (!orgId) return { error: "Choose a workspace to switch to." };
  const token = await getSessionToken();
  if (!token) return { error: "You are not signed in." };

  let session;
  try {
    session = await selectWorkspace(token, orgId);
  } catch (error) {
    return { error: actionErrorMessage(error, { action: "switchWorkspaceAction", orgId }, { fallbackMessage: "Could not switch workspaces." }) };
  }

  await setLocalSession(session.token, session.refreshToken);
  return { switchedTo: session.organization.name };
}

// Calls the backend's idempotent bootstrap endpoint: it looks up an
// existing active membership for the caller (derived from the verified
// JWT, not from any of these arguments) before creating anything, so
// calling this for an already-bootstrapped user is a safe no-op that
// returns their existing organization/role. organizationName is only
// required the first time, to provision a brand-new organization.
async function bootstrapOrganization(accessToken: string, organizationName: string | undefined, fullName: string | undefined) {
  await apiFetch("/api/v1/auth/bootstrap", {
    method: "POST",
    token: accessToken,
    body: JSON.stringify({
      organizationName,
      fullName,
    }),
  });
}

// Matches the stable `details.code` the backend attaches to this specific
// 400 (see app/modules/auth/service.ts's bootstrapSupabaseIdentity) —
// deliberately not matched by message text, which is UI copy, not a
// contract.
function isOrganizationNameRequiredError(err: unknown): boolean {
  if (!(err instanceof ApiClientError) || err.status !== 400) return false;
  const details = err.details;
  return typeof details === "object" && details !== null && (details as { code?: unknown }).code === "organization_name_required";
}
