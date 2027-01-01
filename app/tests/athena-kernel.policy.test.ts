import { classifyAthenaCapability, evaluateAthenaPolicy } from "../modules/athena-kernel/policy";

describe("athena kernel policy adapter", () => {
  it("allows draft_response for every canonical role", () => {
    for (const role of ["owner", "admin", "dispatcher", "technician"]) {
      const decision = evaluateAthenaPolicy({ rawRole: role, orgId: "org-1", userId: "user-1", capability: "draft_response" });
      expect(decision.decision).toBe("allow");
      expect(decision.reasonCode).toBe("athena_a1_draft_response_allowed");
    }
  });

  it("denies mutate_business_record for every canonical role - A1 has no mutating tools", () => {
    for (const role of ["owner", "admin", "dispatcher", "technician"]) {
      const decision = evaluateAthenaPolicy({ rawRole: role, orgId: "org-1", userId: "user-1", capability: "mutate_business_record" });
      expect(decision.decision).toBe("deny");
      expect(decision.reasonCode).toBe("athena_capability_not_available");
    }
  });

  it("normalizes legacy roles itself instead of trusting an upstream canonicalRole (MEDIUM-2)", () => {
    const estimatorDecision = evaluateAthenaPolicy({ rawRole: "estimator", orgId: "org-1", userId: "user-1", capability: "draft_response" });
    expect(estimatorDecision.role).toBe("dispatcher");

    const viewerDecision = evaluateAthenaPolicy({ rawRole: "viewer", orgId: "org-1", userId: "user-1", capability: "draft_response" });
    expect(viewerDecision.role).toBe("technician");
  });

  it("falls back to the safest canonical role for an unrecognized input", () => {
    const decision = evaluateAthenaPolicy({ rawRole: "not-a-real-role", orgId: "org-1", userId: "user-1", capability: "draft_response" });
    expect(decision.role).toBe("technician");
  });

  it("derives permissions from the normalized role, not the raw input", () => {
    const decision = evaluateAthenaPolicy({ rawRole: "owner", orgId: "org-1", userId: "user-1", capability: "draft_response" });
    expect(decision.permissions).toContain("billing.write");
  });

  describe("classifyAthenaCapability", () => {
    it("distinguishes permit commands from a lead-in to an advisory question", () => {
      expect(classifyAthenaCapability("Submit an electrical permit in IN.")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Submit a permit? What forms do I need in Indiana?")).toBe("draft_response");
    });
    it("classifies plain questions as draft_response", () => {
      expect(classifyAthenaCapability("What is the status of this project?")).toBe("draft_response");
      expect(classifyAthenaCapability("Summarize this week's activity")).toBe("draft_response");
    });

    it("classifies mutation-shaped requests as mutate_business_record", () => {
      expect(classifyAthenaCapability("Send the invoice to the customer")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Cancel job 42")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Please approve this estimate")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Schedule a technician for tomorrow")).toBe("mutate_business_record");
    });

    it("does not treat a read-only business-object noun as a mutation request", () => {
      // "invoice" alone is a noun, not an action - a genuine
      // invoice-mutation request pairs with an actual verb ("send"/
      // "create"/"pay"/"charge"), which is covered by the case above.
      expect(classifyAthenaCapability("Which invoices are overdue?")).toBe("draft_response");
      expect(classifyAthenaCapability("What's the total on this invoice?")).toBe("draft_response");
    });

    it("matches keywords on word boundaries, not as substrings of unrelated words", () => {
      expect(classifyAthenaCapability("Can you help me design a proposal layout?")).toBe("draft_response"); // "sign" inside "design"
      expect(classifyAthenaCapability("What's my payment history?")).toBe("draft_response"); // "pay" inside "payment"
      expect(classifyAthenaCapability("Who is the assignment for?")).toBe("draft_response"); // "assign" inside "assignment"
    });

    it("does not treat reading your own schedule as a mutation request (2026-11-25 regression)", () => {
      // "schedule" is a mutation keyword on its own, but these phrases ask
      // about the schedule that already exists - they are read-only, same
      // carve-out as athena-router's dispatch-overview phrases.
      expect(classifyAthenaCapability("What's on my schedule today?")).toBe("draft_response");
      expect(classifyAthenaCapability("How many active jobs do I have today?")).toBe("draft_response");
      expect(classifyAthenaCapability("Draft a short summary of my schedule today for me to review.")).toBe("draft_response");
    });

    it("does not treat interrogative dispatch questions as a mutation request (2026-12-16 Row 12b)", () => {
      expect(classifyAthenaCapability("When is the dispatch scheduled to start for project e9b97cc6-77ce-4dfb-8953-730f0ec7a810?")).toBe("draft_response");
      expect(classifyAthenaCapability("Dispatch the crew at 7")).toBe("mutate_business_record");
      // Imperatives containing "dispatch scheduled" stay mutations
      // (PR #1455 review) — only the interrogative forms are read-only.
      expect(classifyAthenaCapability("Cancel the dispatch scheduled for tomorrow")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Dispatch scheduled crew at 7")).toBe("mutate_business_record");
    });

    it("does not treat read-only material extraction as a mutation request (2026-12-31 staging proof)", () => {
      // The proof's Ask Athena extraction returned the denied state
      // ("Not permitted") because "create a draft material list"
      // matched the bare "create" mutation keyword. Extraction is
      // draft-only and writes no record.
      expect(classifyAthenaCapability("Extract the materials and quantities from this note and create a draft material list: 40 corner CMU, 6 ton #53 limestone")).toBe("draft_response");
      expect(classifyAthenaCapability("Please extract a material list from this photo")).toBe("draft_response");
      expect(classifyAthenaCapability("Draft a material list from these materials")).toBe("draft_response");
    });

    it("still treats extraction paired with a genuine mutation as a mutation request", () => {
      expect(classifyAthenaCapability("Extract the materials and send the list to the customer")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Extract the materials and create an estimate from them")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Extract the materials and update the job")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Create an estimate from these materials")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Extract the materials and create a draft invoice in this project")).toBe("mutate_business_record");
    });

    it("still treats scheduling new work as a mutation request", () => {
      expect(classifyAthenaCapability("Schedule a job for Friday")).toBe("mutate_business_record");
      expect(classifyAthenaCapability("Schedule a technician for tomorrow")).toBe("mutate_business_record");
    });
  });
});
