import { extractBearerToken, verifyOidc } from "eve/channels/auth";
import { inspectIssue } from "./github-client.js";

const PROJECT_ID = "prj_b0tmOrJMfK3l3XTqmuVu6O5ATtHw";
const TEAM = "billykshowalters";
const ISSUE = 910;

async function authenticatePreview(request) {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) return false;
  const result = await verifyOidc(token, {
    issuer: "https://oidc.vercel.com/" + TEAM,
    audiences: ["https://vercel.com/" + TEAM],
    subjects: ["owner:" + TEAM + ":project:tradeos-forge-agent:environment:preview"],
    claims: { project_id: [PROJECT_ID], environment: ["preview"] },
  });
  return result.ok;
}

function reply(status, body, headers = {}) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

export async function runPreviewIssueSmoke(request, {
  env = process.env, authenticate = authenticatePreview, readIssue = inspectIssue,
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
  try {
    const result = await readIssue(ISSUE, { vercelEnv: "preview" });
    if (result.number !== ISSUE) return reply(503, { ok: false, issue: ISSUE });
    return reply(200, { ok: true, issue: ISSUE });
  } catch {
    return reply(503, { ok: false, issue: ISSUE });
  }
}
