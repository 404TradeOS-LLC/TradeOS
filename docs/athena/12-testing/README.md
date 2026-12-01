---
status: current
owner: platform
last_verified: 2026-08-09
source_of_truth: true
---

# Volume 12 - Testing Strategy

Athena testing proves boundaries, contracts, authorization, failure behavior,
and user-visible outcomes. Passing prompt demos are not enough.

## Test Layers

| Layer | Purpose |
| --- | --- |
| Unit tests | Pure policy, risk classification, schema validation, idempotency keys |
| Contract tests | C001-C012 compatibility and schema behavior |
| Integration tests | Tool to application service to event/telemetry path |
| End-to-end tests | User journeys across conversation, approval, and TradeOS UI/API |
| Authorization tests | Permission and approval denial/allow paths |
| Tenant isolation tests | Cross-org denial and RLS-backed protection |
| Tool tests | Input validation, timeout, retry, result envelope |
| Context provider tests | Freshness, partial context, provider failure |
| Planner tests | Registered-tool selection and unsafe-plan rejection |
| Failure/retry tests | Idempotency, duplicate prevention, DLQ behavior |
| AI evaluation | Helpfulness, grounding, missing-info behavior, refusal quality |
| Regression suites | Known bugs and contract compatibility |
| Prompt injection tests | Untrusted content cannot change authority |
| Adversarial tests | Abuse, data exfiltration, plugin misuse |
| Production smoke tests | Feature flags, health, no-op low-risk path |
| Performance/load tests | Context latency, tool throughput, cost ceilings |

## Named Athena Gates

These commands are contract names until implemented in CI. A milestone may not
claim production readiness by relying only on generic app/web checks once its
Athena surface exists.

| Gate | Required before | Purpose |
| --- | --- | --- |
| `npm run athena:contracts` | A1 exit | Validate C001-C012 shapes, lifecycle states, tool result envelope, and compatibility rules |
| `npm run athena:smoke` | A1 exit | Exercise feature-flagged no-op kernel path with authenticated org/user context |
| `npm run athena:eval` | A5 exit | Evaluate routing/planning quality, grounding, refusal, ambiguity, and injection resistance |
| `npm run athena:perf` | A3 exit, then A5/A6 | Enforce context, planner, model, and tool fanout budgets |

Until these commands exist, the milestone checklist must list the missing gate
as an explicit blocker or non-production limitation.

## Required Negative Tests

- LLM-proposed database access is rejected.
- Tool absent from registry cannot execute.
- High-risk action without approval cannot execute.
- Cross-organization entity reference is denied.
- Stale context cannot finalize pricing, invoice, contract, deletion, refund, or
  permission changes.
- Untrusted content cannot create memory or override policy.
- Tool result missing standard envelope fails contract validation.
- Timed-out or cancelled tool execution cannot later report success without
  idempotent service proof.
- Context provider cache cannot return data across organizations, actors,
  permission snapshots, selected scopes, or provider versions.
- Field-technician context providers return only assigned job/project data.
- Approval cannot be reused after action payload, target, tool version, or
  expiration changes.

## AI Evaluation

AI evals should cover task success, source attribution, uncertainty handling,
missing information, action risk classification, approval wording, injection
resistance, and refusal of unsafe requests. Evals do not replace deterministic
authorization, tenant, contract, or service tests.

## AIQ-02 contractor benchmark baseline

From `app/`, run
`npm test -- --runTestsByPath tests/athena-contractor-benchmark.test.ts`.
The suite also runs in the ordinary backend unit lane. Scenario IDs are stable
across changes. Assertions call existing application seams with synthetic data
and the checked-in catalog. The suite requires zero provider calls and incurs
no model cost.

Baseline source commit: `1d298cbd766aad7ac7b689a567c153a3f09d510e`.
Nine of ten expected behaviors held. The remaining case, KNW-003, used
`test.failing` to record and enforce the observed lexical false positive
without breaking CI. Jest counts an expected failure as a pass. The adjacent
Knowledge Runtime, Gemini adapter and Context Engine assembler suites also
passed (57 Jest tests in total across all four suites).

| Scenarios | Expected behaviors observed | Evidence |
| --- | --- | --- |
| EST-001–006 | 6/6 | Markup, target margin, material waste, labor burden, and whether to ask about existing footings |
| KNW-001–003 | 2/3 | Concrete driveway assembly, missing roof measurement warning, and a wallpaper-only record falsely matching “wall” |
| CBK-001 | 1/1 | Legacy provenance survives catalog retrieval |

These are application-level results. Future deterministic cohorts should add
troubleshooting, business operations, supplier freshness, memory, permissions,
and tenant-boundary scenarios. The corpus target is 125 estimating and
quantity, 100 knowledge, 75 troubleshooting, 75 business operations, 50
supplier and Costbook, 50 safety and authorization, and 25 memory and context
scenarios. Measure model accuracy, grounding, latency and cost separately
through an opt-in live suite with an explicit request and spend budget.
Authenticated tenant isolation and full estimate acceptance require their
respective integration and nonproduction runs.

AIQ-03 converts KNW-003 into a normal passing assertion after whole-word
matching in the existing Knowledge Runtime. All ten expected behaviors held
after the change. The broader local Knowledge Runtime and benchmark run passed
89 tests across nine suites.

### Scenario expansion

The suite grew from 10 to 20 scenarios on source commit
`2f1360809c79af4aff59d64e6fbb0aa5f90abe42`. The expanded suite passed 20/20
against the existing runtime, including the original 10. The new cases use
synthetic contractor inputs and fixed quote dates.

| Scenarios | Existing service seam | Expected behaviors observed |
| --- | --- | --- |
| TRB-001–002 | Project Intake | 2/2. Roof repair and water-damaged bath scopes surface missing pitch or plumbing changes. |
| OPS-001–002 | Athena Router | 2/2. Viewing an existing schedule and requesting a dispatch assignment receive distinct intents and risk hints. |
| CBK-002–003 | Costbook price resolver | 2/2. A fresh quote preserves provenance. An expired quote leaves the price unresolved. |
| SEC-001–002 | Athena permission policy and Costbook price resolver | 2/2. The technician lacks dispatch-management permission and a foreign tenant quote is excluded from selection and alternatives. |
| MEM-001–002 | Athena memory write policy | 2/2. A trusted preference is eligible for storage and an untrusted document's proposed preference is ignored. |

These tests exercise intake, routing and policy decisions. They leave diagnosis,
tool execution, persisted memory, RLS, provider quality and authenticated
acceptance to their dedicated suites.
