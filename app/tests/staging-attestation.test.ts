/**
 * OPS-2 staging attestation: fail-closed outside staging, never in
 * production, verdicts only — no env values ever leave the endpoint.
 */
import {
  buildStagingAttestation,
  flagVerdicts,
  SCAFFOLDING_FLAG_NAMES,
} from "../backend/stagingAttestation";
import type { ReadinessPayload } from "../backend/health";

const SHA = "a".repeat(40);
const READY = {
  status: "ready",
  checks: {
    database: { status: "ok", latencyMs: 1 },
    schema: { status: "ok" },
  },
} as unknown as ReadinessPayload;

const STAGING_ENV = {
  RENDER: "true",
  RENDER_GIT_COMMIT: SHA,
  RENDER_GIT_BRANCH: "render-staging-dec28",
  SUPABASE_URL: "https://qfbgdkbamfaasmtjfyru.supabase.co",
  ATHENA_KERNEL_ENABLED: "true",
  BANK_SYNC_ENABLED: "false",
  COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED: "true",
  SOME_SECRET: "must-never-appear",
};

describe("buildStagingAttestation", () => {
  it("attests Render staging with revision, DB readiness, verdicts only", () => {
    const result = buildStagingAttestation(STAGING_ENV, READY);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      status: "attested",
      commitSha: SHA,
      branch: "render-staging-dec28",
      database: { status: "ok", projectRef: "qfbgdkbamfaasmtjfyru" },
    });
    const flags = result.body.flags as Record<string, string>;
    expect(flags.ATHENA_KERNEL_ENABLED).toBe("enabled");
    expect(flags.BANK_SYNC_ENABLED).toBe("disabled");
    expect(JSON.stringify(result.body)).not.toContain("must-never-appear");
  });

  it("404s in production even with staging-looking values", () => {
    expect(
      buildStagingAttestation({ ...STAGING_ENV, VERCEL_ENV: "production" }, READY).status
    ).toBe(404);
    expect(
      buildStagingAttestation({ ...STAGING_ENV, TRADEOS_ENVIRONMENT: "production" }, READY)
        .status
    ).toBe(404);
    expect(buildStagingAttestation({}, READY).status).toBe(404);
    expect(
      buildStagingAttestation({ ...STAGING_ENV, APP_ENVIRONMENT: "production" }, READY)
        .status
    ).toBe(404);
  });

  it("fails closed 503 on non-staging DB ref or unknown revision", () => {
    expect(
      buildStagingAttestation(
        { ...STAGING_ENV, SUPABASE_URL: "https://kssaceuetdjwfqnbzhly.supabase.co" },
        READY
      ).status
    ).toBe(503);
    expect(
      buildStagingAttestation({ ...STAGING_ENV, RENDER_GIT_COMMIT: "not-a-sha" }, READY)
        .status
    ).toBe(503);
  });

  it("503s not_ready when the database check fails", () => {
    const notReady = {
      status: "not_ready",
      checks: { database: { status: "error", latencyMs: 1 }, schema: { status: "ok" } },
    } as unknown as ReadinessPayload;
    const result = buildStagingAttestation(STAGING_ENV, notReady);
    expect(result.status).toBe(503);
    expect(result.body.status).toBe("not_ready");
  });

  it("matches runtime flag parsing (trim + lowercase)", () => {
    expect(flagVerdicts({ ATHENA_KERNEL_ENABLED: " TRUE " }).ATHENA_KERNEL_ENABLED).toBe(
      "enabled"
    );
  });

  it("reports scaffolding flags as unwired regardless of env (ARCH-1)", () => {
    const verdicts = flagVerdicts({
      COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED: "true",
      ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED: "true",
    });
    for (const name of SCAFFOLDING_FLAG_NAMES) {
      expect(verdicts[name]).toBe("scaffolding-unwired");
    }
  });
});
