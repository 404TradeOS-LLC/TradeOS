// S052 admin positive-control role gate.
//
// Billy's Dec 18, 2026 decision: the dedicated synthetic S052 admin identity
// may hold either the `owner` or the `admin` role in the smoke organization
// (owner is a superset of admin). Every other role — member, technician,
// inactive/disabled, foreign, or missing — still refuses, so the evidence
// cannot pass on a non-privileged identity.
const ACCEPTED_S052_ADMIN_ROLES = new Set(["owner", "admin"]);

export function isAcceptedS052AdminRole(role) {
  return ACCEPTED_S052_ADMIN_ROLES.has(role);
}
