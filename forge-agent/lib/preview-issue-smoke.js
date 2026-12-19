import { extractBearerToken, verifyOidc, verifyVercelOidc } from "eve/channels/auth";
import { inspectIssue } from "./github-client.js";

const PROJECT_ID = "prj_b0tmOrJMfK3l3XTqmuVu6O5ATtHw";
const TEAM = "billykshowalters";
const ISSUE = 910;

// Caller authentication matches the Eve session channel (agent/channels/eve.ts):
// a Vercel OIDC bearer for this project, e.g. the operator's development token
// from `vercel env pull`, which Eve accepts as a service principal for other
// same-project environments. The caller never presents the deployment's own
// preview-subject token; that identity is fetched server-side below.
async function authenticateCaller(request) {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) return false;
  const result = await verifyVercelOidc(token, {
    currentVercelProject: { projectId: PROJECT_ID, environment: "preview" },
  });
  return result.ok;
}

async function fetchDeploymentOidcToken() {
  const { getVercelOidcToken } = await import("@vercel/oidc");
  return getVercelOidcToken();
}

// The Connect exchange must run as this Preview deployment itself. Fetch the
// deployment's OIDC token in-process and verify its signature, subject,
// project, and environment before any exchange; fail closed otherwise. The
// token value is never logged, returned, or persisted.
export async function verifiedDeploymentToken({
  getToken = fetchDeploymentOidcToken,
  verify = verifyOidc,
} = {}) {
  const token = await getToken();
  if (typeof token !== "string" || !token.trim()) return null;
  const result = await verify(token, {
    issuer: "https://oidc.vercel.com/" + TEAM,
    audiences: ["https://vercel.com/" + TEAM],
    subjects: ["owner:" + TEAM + ":project:tradeos-forge-agent:environment:preview"],
    claims: { project_id: [PROJECT_ID], environment: ["preview"] },
  });
  return result.ok ? token : null;
}

function reply(status, body, headers = {}) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

export async function runPreviewIssueSmoke(request, {
  env = process.env,
  authenticate = authenticateCaller,
  getDeploymentToken = verifiedDeploymentToken,
  readIssue = inspectIssue,
} = {}) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" || env.VERCEL_PROJECT_ID !== PROJECT_ID) {
    return reply(404, { ok: false });
  }
  if (request.method !== "POST") return reply(405, { ok: false }, { allow: "POST" });
  // Nitro may represent an empty POST as a stream. Never parse or use the body.
  if (new URL(request.url).search) return reply(400, { ok: false });
  try {
    if (!await authenticate(request)) return reply(401, { ok: false }, { "www-authenticate": "Bearer" });
  } catch {
    return reply(401, { ok: false }, { "www-authenticate": "Bearer" });
  }
  let deploymentToken;
  try {
    deploymentToken = await getDeploymentToken();
  } catch {
    deploymentToken = null;
  }
  if (!deploymentToken) return reply(503, { ok: false, issue: ISSUE });
  try {
    const result = await readIssue(ISSUE, { vercelEnv: "preview", vercelToken: deploymentToken });
    if (result.number !== ISSUE) return reply(503, { ok: false, issue: ISSUE });
    return reply(200, {
      ok: true, issue: ISSUE,
      state: typeof result.state === "string" ? result.state : null,
      title: typeof result.title === "string" ? result.title.slice(0, 240) : null,
    });
  } catch {
    return reply(503, { ok: false, issue: ISSUE });
  }
}
