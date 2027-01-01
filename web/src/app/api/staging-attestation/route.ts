/**
 * Public Render-facing staging attestation (OPS-2): Next.js is the
 * public entrypoint on Render while Express stays internal, so this
 * route proxies server-side to the API attestation and forwards its
 * status/body verbatim. Fail-closed: any proxy failure is 503 with
 * no detail; the API itself 404s outside staging/production.
 */
import { logActionError } from "@/lib/action-errors";

export const dynamic = "force-dynamic";

export async function GET() {
  const backend = process.env.BACKEND_API_URL;
  if (!backend) {
    return Response.json(
      { error: "Staging attestation unavailable" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
  try {
    const res = await fetch(`${backend.replace(/\/+$/, "")}/staging-attestation`, {
      cache: "no-store",
    });
    const body = await res.json().catch(() => ({ error: "Staging attestation unavailable" }));
    return Response.json(body, {
      status: res.status,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    logActionError(error, { action: "stagingAttestationRoute" });
    return Response.json(
      { error: "Staging attestation unavailable" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
