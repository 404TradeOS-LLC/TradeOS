import { ATHENA_CANONICAL_EVENT_TYPES, isAthenaEventTypeVersionRegistered, listRegisteredAthenaEventVersions } from "../modules/athena-events/registry";

// Canonical event list must match docs/athena/10-events/README.md's
// "Canonical Business Events" table exactly - the 16 A8 names plus
// CrewAssigned (2026-12-14, Athena assign-crew), each at "1.0.0" only.
const CANONICAL_EVENTS_FROM_DOCS = [
  "LeadCreated",
  "EstimateStarted",
  "EstimateCompleted",
  "ProposalSent",
  "ProposalViewed",
  "JobApproved",
  "JobScheduled",
  "TechnicianAssigned",
  "CrewAssigned",
  "TechnicianArrived",
  "WorkStarted",
  "WorkCompleted",
  "InvoiceGenerated",
  "InvoicePaid",
  "WarrantyActivated",
  "MaintenanceDue",
  "CustomerFollowUpDue",
] as const;

describe("athena-events registry", () => {
  it("seeds exactly the 17 canonical event names from docs/athena/10-events/README.md", () => {
    expect(ATHENA_CANONICAL_EVENT_TYPES.length).toBe(17);
    expect([...ATHENA_CANONICAL_EVENT_TYPES].sort()).toEqual([...CANONICAL_EVENTS_FROM_DOCS].sort());
  });

  it.each(CANONICAL_EVENTS_FROM_DOCS)("registers %s at version 1.0.0", (type) => {
    expect(isAthenaEventTypeVersionRegistered(type, "1.0.0")).toBe(true);
    expect(listRegisteredAthenaEventVersions(type)).toEqual(["1.0.0"]);
  });

  it("returns false for a completely unregistered event type", () => {
    expect(isAthenaEventTypeVersionRegistered("SomethingMadeUp", "1.0.0")).toBe(false);
  });

  it("returns false for an unregistered version of a known event type", () => {
    expect(isAthenaEventTypeVersionRegistered("ProposalSent", "2.0.0")).toBe(false);
  });

  it("returns an empty array from listRegisteredAthenaEventVersions for an unknown type", () => {
    expect(listRegisteredAthenaEventVersions("SomethingMadeUp")).toEqual([]);
  });

  it("is closed by default: no type is registered at every version", () => {
    expect(isAthenaEventTypeVersionRegistered("ProposalSent", "0.9.0")).toBe(false);
    expect(isAthenaEventTypeVersionRegistered("ProposalSent", "latest")).toBe(false);
  });

  it("does not mutate the list returned by listRegisteredAthenaEventVersions across calls", () => {
    const first = listRegisteredAthenaEventVersions("ProposalSent");
    first.push("9.9.9");
    const second = listRegisteredAthenaEventVersions("ProposalSent");
    expect(second).toEqual(["1.0.0"]);
  });
});
