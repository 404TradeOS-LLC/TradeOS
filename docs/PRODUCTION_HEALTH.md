---
status: current
owner: platform
last_verified: 2026-08-12
---

# Production Health Contract

TradeOS exposes separate liveness and readiness probes so operators and automated repair agents can distinguish a running process from a service that can actually serve production traffic.

## `GET /health`

`/health` is the liveness probe. It is dependency-free and should remain fast even when PostgreSQL or another downstream service is unavailable.

The response includes status, service name, application version, timestamp, process uptime, and deployment commit SHA when available. It also includes `environment`, the Vercel environment the deployment runs in (`production` | `preview` | `development`, from `VERCEL_ENV`), omitted when the runtime publishes no recognized value. Evidence automation (S071) verifies that environment from the deployment instead of trusting an operator attestation: staging and PR-preview deployments report `preview`, production reports `production`. A successful `/health` proves the API process is running; it does not prove the database is reachable.

## `GET /ready`

`/ready` is the traffic-readiness probe. It performs a minimal `SELECT 1` against the shared base Prisma client, then probes `information_schema.columns` for the 34-pair frontend-critical schema contract (`FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS`, see `docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md`). Success returns HTTP 200 with `status: "ready"` and database latency. Failure returns HTTP 503 with `status: "not_ready"` and sanitized component status. Credentials, connection strings, hostnames, query details, and stack traces are never returned.

`checks.database` also carries `projectRef`, the public Supabase project ref of the configured data plane (derived from `DATABASE_URL` or `SUPABASE_URL`), so staging attestation can verify the deployment talks to the intended project before excusing missing bindings. It is an identifier, not a credential: no secret, connection string, or hostname is returned. When `DATABASE_URL` is explicitly configured but its PostgreSQL project identity cannot be validated (including a `host` override), readiness omits `projectRef` rather than trusting a separately configured `SUPABASE_URL`; the latter is used only when `DATABASE_URL` is absent.

Readiness failures emit the structured log event `health.readiness_failed` with component, latency, and normalized error message.

Transient probe failures are retried before the service reports not_ready: when the probe throws — for example, the Supabase shared pooler intermittently rejecting the first connection after a long idle period with a Prisma P1000 auth error (issue #1111) — `checkReadiness` retries the probe up to two more times with a 500 ms backoff, logging each failed attempt as `health.readiness_attempt_failed` (warn). Only after all three attempts fail does it emit `health.readiness_failed` and return 503. A probe that succeeds but reports missing schema columns is a real schema gap and is not retried.

## Monitoring and repair-agent use

1. `/health` fails: investigate deployment, runtime start, routing, DNS, or platform availability.
2. `/health` succeeds but `/ready` fails: prioritize database connectivity, configuration, connection limits, or database availability.
3. Both succeed but authenticated workflows fail: investigate auth, tenancy/RLS, route behavior, domain logic, or frontend/backend integration.

These probes remain unauthenticated because they expose intentionally minimal non-tenant health information.

## Future observability

This is the base layer for richer observability: external error tracking, deployment correlation, latency/error-rate aggregation, alert routing, and dependency-specific readiness checks. Optional integrations should not make the API globally unready unless they are truly required to serve traffic.
