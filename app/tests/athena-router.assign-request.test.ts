import { parseAssignCrewRequest, parseAssignTechnicianRequest } from "../modules/athena-router/assignRequest";

const JOB = "11111111-1111-4111-8111-111111111111";
const CREW = "22222222-2222-4222-8222-222222222222";
const TECH_A = "33333333-3333-4333-8333-333333333333";
const TECH_B = "44444444-4444-4444-8444-444444444444";

describe("parseAssignCrewRequest", () => {
  it("parses a crew group assignment with explicit job", () => {
    expect(parseAssignCrewRequest(`Assign crew ${CREW} to job ${JOB}`)).toEqual({ jobId: JOB, crewGroupId: CREW });
    expect(parseAssignCrewRequest(`please assign the crew group ${CREW} to job ${JOB}.`)).toEqual({ jobId: JOB, crewGroupId: CREW });
  });

  it("resolves 'this job' from selected scope only", () => {
    expect(parseAssignCrewRequest(`Assign crew ${CREW} to this job`, JOB)).toEqual({ jobId: JOB, crewGroupId: CREW });
    expect(parseAssignCrewRequest(`Assign crew ${CREW} to this job`)).toBeNull();
    expect(parseAssignCrewRequest(`Assign crew ${CREW} to this job`, "not-a-guid")).toBeNull();
  });

  it("parses an ad-hoc technician set as a crew", () => {
    expect(parseAssignCrewRequest(`Assign technicians ${TECH_A}, ${TECH_B} to job ${JOB}`)).toEqual({
      jobId: JOB,
      technicianIds: [TECH_A, TECH_B],
    });
  });

  it("fails closed on names, partial ids, and extra instructions", () => {
    expect(parseAssignCrewRequest("Assign the framing crew to the Friday job")).toBeNull();
    expect(parseAssignCrewRequest(`Assign crew ${CREW} to job ${JOB} and send the invoice`)).toBeNull();
    expect(parseAssignCrewRequest(`Assign crew ${CREW.slice(0, 8)} to job ${JOB}`)).toBeNull();
    expect(parseAssignCrewRequest(`Remove crew ${CREW} from job ${JOB}`)).toBeNull();
  });
});

describe("parseAssignTechnicianRequest", () => {
  it("parses a technician assignment, defaulting the role to technician", () => {
    expect(parseAssignTechnicianRequest(`Assign technician ${TECH_A} to job ${JOB}`)).toEqual({
      jobId: JOB,
      technicianId: TECH_A,
      assignmentRole: "technician",
    });
    expect(parseAssignTechnicianRequest(`Assign technician ${TECH_A} to this job as lead`, JOB)).toEqual({
      jobId: JOB,
      technicianId: TECH_A,
      assignmentRole: "lead",
    });
  });

  it("fails closed on names and unknown roles", () => {
    expect(parseAssignTechnicianRequest("Assign a technician to the Friday drywall job")).toBeNull();
    expect(parseAssignTechnicianRequest(`Assign technician ${TECH_A} to job ${JOB} as foreman`)).toBeNull();
    expect(parseAssignTechnicianRequest(`Assign technician ${TECH_A} to this job`)).toBeNull();
  });
});
