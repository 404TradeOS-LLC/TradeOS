import { classifyAthenaIntent } from "../modules/athena-router/classifier";
import { deriveDocumentSearchQuery, parseCodeReferenceQuery } from "../modules/athena-router/codeReferences";
import { routeAthenaRequest } from "../modules/athena-router/router";
import type { AthenaRoutingStrategy } from "../modules/athena-router/types";

describe("classifyAthenaIntent", () => {
  it("classifies plain questions as draft_response", () => {
    expect(classifyAthenaIntent("What is the status of this project?").intent).toBe("draft_response");
    expect(classifyAthenaIntent("Summarize this week's activity").intent).toBe("draft_response");
  });

  it("classifies mutation-shaped requests as mutate_business_record with a high risk hint", () => {
    for (const message of ["Send the invoice to the customer", "Cancel job 42", "Please approve this estimate"]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("mutate_business_record");
      expect(result.riskHint).toBe("high");
      expect(result.requestedContextIntents).toEqual([]);
    }
  });

  it("does not treat a read-only business-object noun as a mutation request", () => {
    expect(classifyAthenaIntent("Which invoices are overdue?").intent).toBe("draft_response");
    expect(classifyAthenaIntent("What's the total on this invoice?").intent).toBe("draft_response");
  });

  it.each([
    "Take the patio line off the estimate",
    "Could you take the price of labor line item off this estimate?",
  ])("routes %s as a high-risk estimate change without read context", (message) => {
    expect(classifyAthenaIntent(message)).toMatchObject({
      intent: "mutate_business_record",
      riskHint: "high",
      requestedContextIntents: [],
    });
  });

  it("preserves a read-only question about a proposed line removal", () => {
    expect(classifyAthenaIntent("What happens if I take the patio line off the estimate?")).toMatchObject({
      intent: "knowledge_lookup",
      requestedContextIntents: ["estimate_review", "costbook_lookup"],
    });
  });

  it("matches mutation keywords on word boundaries, not as substrings of unrelated words", () => {
    expect(classifyAthenaIntent("Can you help me design a proposal layout?").intent).toBe("draft_response"); // "sign" inside "design"
    expect(classifyAthenaIntent("What's my payment history?").intent).toBe("draft_response"); // "pay" inside "payment"
    expect(classifyAthenaIntent("Who is the assignment for?").intent).toBe("draft_response"); // "assign" inside "assignment"
  });

  it("classifies dispatch-overview phrases correctly, populating requestedContextIntents", () => {
    for (const message of ["Show me the dispatch board", "What's on the job board today?", "Give me a schedule overview", "Who's working today?", "What are today's jobs?"]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("dispatch_overview");
      expect(result.requestedContextIntents).toEqual(["dispatch_overview"]);
      expect(result.riskHint).toBe("low");
    }
  });

  it("does not let a bare mutation verb inside a dispatch-overview phrase win - dispatch/schedule as nouns beat dispatch/schedule as verbs", () => {
    // "dispatch" and "schedule" are both mutation keywords on their own, but
    // these specific phrases are read-only requests, not action requests.
    expect(classifyAthenaIntent("Can I see the dispatch board?").intent).toBe("dispatch_overview");
    expect(classifyAthenaIntent("Pull up the schedule overview for the team").intent).toBe("dispatch_overview");
  });

  it("classifies knowledge-lookup phrases correctly, populating requestedContextIntents", () => {
    for (const message of ["What's the cost of drywall?", "What's the price of a water heater?", "What's the labor rate for plumbing?", "What's the material cost for flooring?", "How much does a new roof cost?"]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("knowledge_lookup");
      // AIE-002: a knowledge question also asks the org costbook, so the
      // model sees the priced materials behind the reference answer.
      expect(result.requestedContextIntents).toEqual(["knowledge_lookup", "costbook_lookup"]);
      expect(result.riskHint).toBe("low");
    }
  });

  it.each([
    "Price check on 2x4s",
    "Please price check on copper pipe?",
    "What's drywall running these days?",
    "What is copper pipe running these days?",
  ])("routes %s through existing sourcing context", (message) => {
    expect(classifyAthenaIntent(message)).toMatchObject({
      intent: "knowledge_lookup",
      riskHint: "low",
      requestedContextIntents: ["knowledge_lookup", "costbook_lookup"],
    });
  });

  it("does not treat an empty price check or a mixed write as a read", () => {
    expect(classifyAthenaIntent("Price check on?").intent).toBe("draft_response");
    expect(classifyAthenaIntent("What's running these days?").intent).toBe("draft_response");
    expect(classifyAthenaIntent("What's drywall running these days? Cancel the order.").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Price check on 2x4s and cancel my order").intent).toBe("mutate_business_record");
  });

  it.each([
    "What is the cost of drywall, and what markup do I prefer?",
    "How much does a new roof cost? Remember I prefer GAF shingles.",
    "What is the cost of drywall using my preferences?",
  ])("keeps knowledge and costbook and includes explicitly requested preferences for %s", (message) => {
    expect(classifyAthenaIntent(message)).toMatchObject({
      intent: "knowledge_lookup",
      riskHint: "low",
      requestedContextIntents: ["knowledge_lookup", "costbook_lookup", "memory_preferences"],
    });
  });

  it.each([
    "What is the cost of drywall?",
    "What is the cost of drywall? Remember to check stock.",
    "What is the cost of drywall? Send my preferences to the customer.",
  ])("does not add memory context to pricing query %s", (message) => {
    expect(classifyAthenaIntent(message).requestedContextIntents).toEqual(["knowledge_lookup", "costbook_lookup"]);
  });

  it("classifies estimate questions as knowledge_lookup with estimate and costbook intents (AIE-002)", () => {
    for (const message of ["What's the total on this estimate?", "Quote me a price for a new water heater", "What changed in change order 2?"]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("knowledge_lookup");
      expect(result.requestedContextIntents).toEqual(["estimate_review", "costbook_lookup"]);
      expect(result.riskHint).toBe("low");
      expect(result.reasonCode).toBe("athena_router_estimate_review_matched");
    }
  });

  it("classifies memory/preference questions as draft_response with the memory intent (AIE-002)", () => {
    for (const message of ["Remember my preferred markup is 20%", "What are my preferences for estimates?", "I prefer copper over PEX"]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("draft_response");
      expect(result.requestedContextIntents).toEqual(["memory_preferences"]);
      expect(result.riskHint).toBe("low");
      expect(result.reasonCode).toBe("athena_router_memory_preferences_matched");
    }
  });

  it("preserves the memory intent when a preference question mentions an estimate (AIE-002 review)", () => {
    for (const message of ["What are my preferences for this estimate?", "What do you remember about my preferred quote markup?"]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("knowledge_lookup");
      expect(result.requestedContextIntents).toEqual(["estimate_review", "costbook_lookup", "memory_preferences"]);
      expect(result.riskHint).toBe("low");
      expect(result.reasonCode).toBe("athena_router_estimate_review_matched");
    }
  });

  it("keeps an approval verb ahead of an estimate phrase, so approving an estimate is still a mutation (AIE-002)", () => {
    const result = classifyAthenaIntent("Please approve this estimate");
    expect(result.intent).toBe("mutate_business_record");
    expect(result.riskHint).toBe("high");
    expect(result.requestedContextIntents).toEqual([]);
  });

  it("prefers dispatch-overview and knowledge-lookup phrases over the generic mutation match (specific beats generic)", () => {
    // Neither phrase set should ever fall through to mutate_business_record
    // just because a mutation keyword also appears in the same sentence.
    expect(classifyAthenaIntent("Book me a look at the dispatch board").intent).toBe("dispatch_overview");
  });

  it("treats reading your own schedule as a dispatch-overview request, not a mutation (2026-11-25 regression)", () => {
    // "schedule" is a mutation keyword on its own, but these phrases ask
    // about the schedule that already exists - they are read-only.
    for (const message of [
      "What's on my schedule today?",
      "How many active jobs do I have today?",
      "Draft a short summary of my schedule today for me to review.",
    ]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("dispatch_overview");
      expect(result.requestedContextIntents).toEqual(["dispatch_overview"]);
      expect(result.riskHint).toBe("low");
    }
  });

  it("treats interrogative dispatch questions as dispatch-overview, not a mutation (2026-12-16 Row 12b)", () => {
    for (const message of [
      "When is the dispatch scheduled to start for project e9b97cc6-77ce-4dfb-8953-730f0ec7a810?",
      "What time is the dispatch tomorrow?",
    ]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("dispatch_overview");
      expect(result.requestedContextIntents).toEqual(["dispatch_overview"]);
      expect(result.riskHint).toBe("low");
    }
    // Imperative dispatching is still a mutation request — including
    // imperatives that contain the words "dispatch scheduled" (PR #1455
    // review: the bare phrase must not pull commands onto the read path).
    expect(classifyAthenaIntent("Dispatch the crew at 7").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Cancel the dispatch scheduled for tomorrow").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Dispatch scheduled crew at 7").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Create a stated-total draft estimate with a stated total of $700").intent).toBe("mutate_business_record");
  });

  it("treats read-only material extraction as a draft response, not a mutation (2026-12-31 staging proof)", () => {
    // Ask Athena extraction returned the denied state ("Not permitted",
    // HTTP 403) because "create a draft material list" matched the bare
    // "create" mutation keyword; extraction writes no business record.
    for (const message of [
      "Extract the materials and quantities from this note and create a draft material list: 40 corner CMU, 6 ton #53 limestone",
      "Please extract a material list from this photo",
      "Draft a material list from these materials",
    ]) {
      const result = classifyAthenaIntent(message);
      expect(result.intent).toBe("draft_response");
      expect(result.riskHint).toBe("low");
      expect(result.reasonCode).toBe("athena_router_material_extraction_matched");
    }
    // Extraction paired with a genuine mutation stays a mutation.
    expect(classifyAthenaIntent("Extract the materials and send the list to the customer").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Extract the materials and create an estimate from them").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Extract the materials and update the job").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Create an estimate from these materials").intent).toBe("mutate_business_record");
    // Draft-record creation is not stripped (Codex review, PR #1820).
    expect(classifyAthenaIntent("Extract the materials and create a draft invoice in this project").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Extract the materials and create a draft estimate").intent).toBe("mutate_business_record");
    // Lookup context survives the carve-out (Codex review, PR #1820).
    const priced = classifyAthenaIntent("Draft a material list from this note and include the price of CMU from my Costbook");
    expect(priced.intent).toBe("draft_response");
    expect(priced.requestedContextIntents).toEqual(["knowledge_lookup", "costbook_lookup"]);
  });

  it("still treats scheduling new work as a mutation request", () => {
    expect(classifyAthenaIntent("Schedule a job for Friday").intent).toBe("mutate_business_record");
    expect(classifyAthenaIntent("Schedule a technician for tomorrow").intent).toBe("mutate_business_record");
  });

  it("carries a distinct reasonCode per matched branch", () => {
    expect(classifyAthenaIntent("Show me the dispatch board").reasonCode).toBe("athena_router_dispatch_overview_matched");
    expect(classifyAthenaIntent("What's the cost of drywall?").reasonCode).toBe("athena_router_knowledge_lookup_matched");
    expect(classifyAthenaIntent("What's the total on this estimate?").reasonCode).toBe("athena_router_estimate_review_matched");
    expect(classifyAthenaIntent("Remember my preferred markup is 20%").reasonCode).toBe("athena_router_memory_preferences_matched");
    expect(classifyAthenaIntent("Send the invoice").reasonCode).toBe("athena_router_mutation_keyword_matched");
    expect(classifyAthenaIntent("What is the status of this project?").reasonCode).toBe("athena_router_default_draft_response");
  });

  it("records a fallback outcome when no routing strategy matches", () => {
    const outcome = routeAthenaRequest("What is the status of this project?");
    expect(outcome.decision.intent).toBe("draft_response");
    expect(outcome.decision.fallbackApplied).toBe(true);
    expect(outcome.decision.strategyId).toBe("fallback");
    expect(outcome.logs).toEqual([{ strategyId: "keyword_classifier", matched: false, reasonCode: "athena_router_strategy_no_match" }]);
  });

  it("continues past a failing strategy and still returns the first successful downstream match", () => {
    const failing: AthenaRoutingStrategy = {
      id: "failing",
      route() {
        throw new Error("boom");
      },
    };
    const keyword: AthenaRoutingStrategy = {
      id: "keyword",
      route(message) {
        return classifyAthenaIntent(message);
      },
    };

    const outcome = routeAthenaRequest("Show me the dispatch board", [failing, keyword]);
    expect(outcome.decision.intent).toBe("dispatch_overview");
    expect(outcome.decision.strategyId).toBe("keyword");
    expect(outcome.decision.fallbackApplied).toBe(false);
    expect(outcome.logs).toEqual([
      {
        strategyId: "failing",
        matched: false,
        reasonCode: "athena_router_strategy_error",
        errorMessage: "boom",
      },
      {
        strategyId: "keyword",
        matched: true,
        reasonCode: "athena_router_dispatch_overview_matched",
      },
    ]);
  });
});

describe("code and permit references", () => {
  it.each([
    "What permits do I need for a deck in Vigo County, Indiana?",
    "Do I need a permit in IN?",
    "What forms do I need to submit a permit in IN?",
    "Find electrical code references in IN.",
    // CodeRabbit Minor: lowercase state codes resolve ("tx" -> "TX").
    "Do I need a permit in tx?",
  ])("routes %s to advisory references", (message) => {
    expect(classifyAthenaIntent(message)).toMatchObject({ intent: "code_references", riskHint: "low" });
  });

  it.each(["Show my permits.", "What is my permit status?", "What is the error code?"])(
    "keeps %s outside code-reference retrieval",
    (message) => {
      expect(classifyAthenaIntent(message).intent).not.toBe("code_references");
    },
  );

  it.each([
    "Submit a permit in IN.",
    "Submit an electrical permit in IN.",
    "Please file a building permit application in Texas.",
    "Could you file a permit?",
  ])("routes %s to high-risk change handling", (message) => {
    expect(classifyAthenaIntent(message)).toMatchObject({
      intent: "mutate_business_record",
      riskHint: "high",
      requestedContextIntents: [],
    });
  });

  it.each([
    "Submit a permit? What forms do I need in Indiana?",
    "File a permit application ? What forms do I need?",
  ])("keeps a framing question like %s in draft handling", (message) => {
    expect(classifyAthenaIntent(message).intent).toBe("draft_response");
  });

  // CodeRabbit Minor: a bare location reply is the answer to the kernel's
  // "Which state is the job in?" clarification — the chat route sends only
  // the new reply, so the location alone must still route to the lookup.
  it.each(["Vigo County, IN", "IN", "Texas"])("routes bare location %s to advisory references", (message) => {
    expect(classifyAthenaIntent(message)).toMatchObject({ intent: "code_references", riskHint: "low" });
  });

  it("does not route a priced question with a state in it to code references", () => {
    expect(classifyAthenaIntent("What's the price of copper in Texas?").intent).toBe("knowledge_lookup");
  });
});

describe("parseCodeReferenceQuery", () => {
  it("normalizes lowercase state codes before the map lookup", () => {
    expect(parseCodeReferenceQuery("Do I need a permit in tx?")).toEqual({ state: "TX" });
    expect(parseCodeReferenceQuery("Do I need a permit in IN?")).toEqual({ state: "IN" });
    expect(parseCodeReferenceQuery("What permits do I need for a deck in Vigo County, Indiana?")).toEqual({
      state: "IN",
      county: "Vigo",
    });
  });

  it("parses a bare location reply with no topic", () => {
    expect(parseCodeReferenceQuery("Vigo County, IN")).toEqual({ state: "IN", county: "Vigo" });
    expect(parseCodeReferenceQuery("IN")).toEqual({ state: "IN" });
    expect(parseCodeReferenceQuery("Texas")).toEqual({ state: "TX" });
  });

  it("finds the location when it is not the final segment", () => {
    expect(parseCodeReferenceQuery("What permits do I need in Texas for electrical work?")).toEqual({
      state: "TX",
      topic: "electrical",
    });
    expect(parseCodeReferenceQuery("Do I need a permit in Texas for a deck?")).toEqual({ state: "TX" });
    expect(parseCodeReferenceQuery("Do I need a permit for electrical work in Indiana?")).toEqual({
      state: "IN",
      topic: "electrical",
    });
  });

  it("does not route conversational words to the lookup", () => {
    // "Hi" and "Ok" coincide with the HI/OK codes; only an uppercase
    // two-letter bare code counts. Full questions still resolve lowercase
    // codes ("in tx?").
    expect(parseCodeReferenceQuery("Hi")).toBeNull();
    expect(parseCodeReferenceQuery("Ok")).toBeNull();
    expect(parseCodeReferenceQuery("in")).toBeNull();
    expect(classifyAthenaIntent("Hi").intent).toBe("draft_response");
    expect(classifyAthenaIntent("Ok").intent).toBe("draft_response");
    expect(parseCodeReferenceQuery("OK")).toEqual({ state: "OK" });
    expect(classifyAthenaIntent("OK")).toMatchObject({ intent: "code_references" });
  });

  it("returns null when no state can be resolved", () => {
    // No location at all, and a county with no state.
    expect(parseCodeReferenceQuery("Do I need a permit?")).toBeNull();
    expect(parseCodeReferenceQuery("Vigo County")).toBeNull();
  });
});

describe("deriveDocumentSearchQuery", () => {
  it("removes the parsed location so a federal passage is not rejected for missing it", () => {
    // CodeRabbit round on PR #1280, thread 1 of 8: the federal
    // scaffold passage never mentions Vigo, so "vigo" and "county"
    // must not ride along as search terms.
    expect(deriveDocumentSearchQuery("How much does a scaffold cost in Vigo County, IN?")).toBe(
      "How much does a scaffold cost"
    );
    expect(deriveDocumentSearchQuery("What permits do I need in Vigo County, IN?")).toBe(
      "What permits do I need"
    );
  });

  it("removes a mid-message location and keeps the rest of the question", () => {
    expect(deriveDocumentSearchQuery("What permits do I need in Texas for electrical work?")).toBe(
      "What permits do I need electrical work?"
    );
    expect(deriveDocumentSearchQuery("Do I need a permit for electrical work in Indiana?")).toBe(
      "Do I need a permit electrical work"
    );
  });

  it("returns the message unchanged when no location parses", () => {
    expect(deriveDocumentSearchQuery("scaffold fall protection")).toBe("scaffold fall protection");
    expect(deriveDocumentSearchQuery("Do I need a permit?")).toBe("Do I need a permit?");
    expect(deriveDocumentSearchQuery("Vigo County")).toBe("Vigo County");
  });

  it("returns a bare location reply unchanged — stripping it would leave nothing to search", () => {
    expect(deriveDocumentSearchQuery("Vigo County, IN")).toBe("Vigo County, IN");
    expect(deriveDocumentSearchQuery("Texas")).toBe("Texas");
  });
});
