/**
 * ABC Supply environment gate (#719).
 *
 * Sandbox is the only callable environment until ABC grants Third-Party
 * Aggregator production approval in writing. Production hosts/credentials
 * are deliberately NOT guessed here: they arrive with ABC's approval and
 * land as reviewed constants + Billy-placed secrets in a separate PR.
 * Setting ABC_SUPPLY_PRODUCTION_ENABLED=true before that approval fails
 * closed instead of silently calling sandbox (or an invented host).
 */
export type AbcEnvironment = "sandbox";

export const ABC_SANDBOX_API_BASE = "https://partners-sb.abcsupply.com";
export const ABC_SANDBOX_AUTHORIZE_URL =
  "https://sandbox.auth.partners.abcsupply.com/oauth2/aus1vp07knpuqf6Xz0h8/v1/authorize";
export const ABC_SANDBOX_TOKEN_URL =
  "https://sandbox.auth.partners.abcsupply.com/oauth2/aus1vp07knpuqf6Xz0h8/v1/token";

/** Env names proposed for production; created only after ABC approval. */
export const ABC_PRODUCTION_ENV_NAMES = [
  "ABC_SUPPLY_PRODUCTION_CLIENT_ID",
  "ABC_SUPPLY_PRODUCTION_CLIENT_SECRET",
] as const;

/** Thrown when ABC production is requested before ABC's written approval. */
export class AbcProductionNotApprovedError extends Error {
  readonly code = "abc_production_not_approved" as const;

  constructor(message: string) {
    super(message);
    this.name = "AbcProductionNotApprovedError";
  }
}

/**
 * The single environment decision every ABC entry point must make before
 * loading credentials, minting tokens, building authorize URLs, or calling
 * ABC. Accepted flag values are pinned: unset/empty/"false" (any case) is
 * sandbox; "true" fails closed until ABC approval lands; anything else is
 * a misconfiguration and also fails closed rather than silently running
 * sandbox under a flag the operator believed enabled production.
 */
export function resolveAbcEnvironment(
  env: Record<string, string | undefined> = process.env,
): AbcEnvironment {
  const flag = env.ABC_SUPPLY_PRODUCTION_ENABLED?.trim().toLowerCase();
  if (flag === undefined || flag === "" || flag === "false") return "sandbox";
  if (flag === "true") {
    throw new AbcProductionNotApprovedError(
      "ABC production is not approved yet (#719): production hosts and " +
        "credentials must come from ABC's written aggregator approval. " +
        "Refusing to substitute sandbox or guessed production endpoints.",
    );
  }
  throw new AbcProductionNotApprovedError(
    "ABC_SUPPLY_PRODUCTION_ENABLED has an unrecognized value (#719): " +
      'only "true" or "false" are accepted, and production is not ' +
      "approved yet. Refusing to guess the ABC environment.",
  );
}
