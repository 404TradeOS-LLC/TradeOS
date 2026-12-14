// Deterministic assign-request parsing for chat planner discovery
// (follow-up to #1428: assign-crew registered/governed but not
// auto-discovered by the chat planner's mutate intent; assign-technician
// had the same gap). Mirrors codeReferences.ts: explicit identifiers only,
// never inferred. A crew/technician is identified by its GUID in the
// message; the job is the GUID in the message or the chat's selected
// scope job. Name-based resolution is deliberately absent - resolving a
// spoken name to a record is a database lookup with ambiguity handling,
// not a keyword parse, and guessing an identity for a mutating tool would
// violate the fail-closed posture. Anything that does not parse exactly
// returns null and the request stays on the existing mutate path
// (needs_clarification plan, denied by policy).

const GUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const GUID_PATTERN = new RegExp(`^${GUID}$`);

// "assign crew <guid> to job <guid>" / "assign crew group <guid> to this job"
const ASSIGN_CREW_GROUP = new RegExp(
  `^\\s*(?:please\\s+)?assign\\s+(?:the\\s+)?crew(?:\\s+group)?\\s+(${GUID})\\s+to\\s+(?:job\\s+(${GUID})|this\\s+job)\\s*[.!]?\\s*$`,
  "i",
);
// "assign technicians <guid>, <guid> to job <guid>" (ad-hoc crew set)
const ASSIGN_CREW_TECHNICIANS = new RegExp(
  `^\\s*(?:please\\s+)?assign\\s+(?:the\\s+)?technicians\\s+(${GUID}(?:\\s*,\\s*${GUID})*)\\s+to\\s+(?:job\\s+(${GUID})|this\\s+job)\\s*[.!]?\\s*$`,
  "i",
);
// "assign technician <guid> to job <guid> as lead|technician|helper"
const ASSIGN_TECHNICIAN = new RegExp(
  `^\\s*(?:please\\s+)?assign\\s+(?:the\\s+)?technician\\s+(${GUID})\\s+to\\s+(?:job\\s+(${GUID})|this\\s+job)(?:\\s+as\\s+(lead|technician|helper))?\\s*[.!]?\\s*$`,
  "i",
);

export interface AssignCrewRequest {
  jobId: string;
  crewGroupId?: string;
  technicianIds?: string[];
}

export interface AssignTechnicianRequest {
  jobId: string;
  technicianId: string;
  assignmentRole: "lead" | "technician" | "helper";
}

function resolveJobId(messageJobId: string | undefined, scopeJobId: string | undefined): string | null {
  const jobId = messageJobId ?? scopeJobId;
  return jobId && GUID_PATTERN.test(jobId) ? jobId : null;
}

/** Parses an explicit assign-crew request, or null when it does not parse exactly. */
export function parseAssignCrewRequest(message: string, scopeJobId?: string): AssignCrewRequest | null {
  const group = ASSIGN_CREW_GROUP.exec(message);
  if (group) {
    const jobId = resolveJobId(group[2], scopeJobId);
    return jobId ? { jobId, crewGroupId: group[1] } : null;
  }
  const technicians = ASSIGN_CREW_TECHNICIANS.exec(message);
  if (technicians) {
    const jobId = resolveJobId(technicians[2], scopeJobId);
    if (!jobId) return null;
    const technicianIds = technicians[1].split(",").map((id) => id.trim());
    return { jobId, technicianIds };
  }
  return null;
}

/** Parses an explicit assign-technician request, or null when it does not parse exactly. */
export function parseAssignTechnicianRequest(message: string, scopeJobId?: string): AssignTechnicianRequest | null {
  const match = ASSIGN_TECHNICIAN.exec(message);
  if (!match) return null;
  const jobId = resolveJobId(match[2], scopeJobId);
  if (!jobId) return null;
  const assignmentRole = (match[3]?.toLowerCase() ?? "technician") as AssignTechnicianRequest["assignmentRole"];
  return { jobId, technicianId: match[1], assignmentRole };
}
