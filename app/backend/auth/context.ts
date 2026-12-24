import type { CanonicalRole, DomainPermission, SupportedRole } from "../../domain";

export interface AuthContext {
  userId: string;
  orgId: string;
  role: SupportedRole;
  canonicalRole?: CanonicalRole;
  permissions?: readonly DomainPermission[];
  email?: string;
  /** MFA proof state for this session (local mfa claim or Supabase session binding). */
  mfaVerified?: boolean;
  mfaEnrolled?: boolean;
  /** Supabase session_id when present; used only to bind MFA proof. */
  sessionId?: string;
}
