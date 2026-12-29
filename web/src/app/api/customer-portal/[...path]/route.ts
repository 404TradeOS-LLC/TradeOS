import { NextRequest } from "next/server";
import { getCustomerPortalSessionToken } from "@/lib/customer-portal-session";
import {
  customerPortalMutationCarriesSignature,
  isAllowedCustomerPortalMutation,
  shapeCustomerPortalMutationBody,
} from "@/lib/customer-portal-proxy";
import { shouldRejectProxyMutation } from "@/lib/proxy-origin";
import { buildProxyPath } from "@/lib/proxy-path";

const BACKEND_API_URL = process.env.BACKEND_API_URL ?? "http://localhost:4000";

function portalResponseHeaders(upstream: Response): Headers {
  const headers = new Headers();
  const contentType = upstream.headers.get("content-type");
  const disposition = upstream.headers.get("content-disposition");
  if (contentType) headers.set("content-type", contentType);
  if (disposition) headers.set("content-disposition", disposition);
  headers.set("cache-control", "private, no-store, max-age=0");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-content-type-options", "nosniff");
  return headers;
}

async function handle(request: NextRequest, path: string[]): Promise<Response> {
  const token = await getCustomerPortalSessionToken();
  if (!token) return Response.json({ error: "Customer portal session is required" }, { status: 401 });
  const upstreamPath = buildProxyPath(path);
  if (upstreamPath === null) return Response.json({ error: "Invalid proxy path" }, { status: 400 });
  const upstream = await fetch(`${BACKEND_API_URL}/api/v1/customer-portal/${upstreamPath}${request.nextUrl.search}`, {
    method: request.method,
    headers: { "x-tradeos-portal-session": token },
    cache: "no-store",
  });
  return new Response(upstream.body, { status: upstream.status, headers: portalResponseHeaders(upstream) });
}

// Portal mutations (S055 repair): the product UI signs/accepts through
// server actions, but API callers on the web origin (the S055 evidence
// scenario's accept + sign refusal matrix) POST to this catch-all, which
// previously exported only GET and answered 405. POST now forwards ONLY
// the four backend portal-session mutations (proposal accept/decline,
// contract sign, S103 invoice pay — see lib/customer-portal-proxy.ts) with the JSON body,
// behind the same same-origin mutation guard as the staff proxy. Every
// other POST stays 405, preserving the S068/S069 certified negatives
// (no portal change-order decision or closeout mutation exists) and
// keeping redeem/access-token endpoints off this surface. Tenant and
// customer scoping remain entirely the backend portal session's job;
// the HttpOnly cookie value is forwarded as a header server-side and
// never reaches the caller.
async function handleMutation(request: NextRequest, path: string[]): Promise<Response> {
  if (!isAllowedCustomerPortalMutation(path)) {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { allow: "GET" } },
    );
  }
  if (
    shouldRejectProxyMutation(
      request.method,
      request.url,
      request.headers.get("origin"),
      request.headers.get("sec-fetch-site"),
      false,
      { forwardedHost: request.headers.get("x-forwarded-host"), forwardedProto: request.headers.get("x-forwarded-proto") },
    )
  ) {
    return Response.json({ error: "Cross-origin portal mutation is not allowed" }, { status: 403 });
  }
  const token = await getCustomerPortalSessionToken();
  if (!token) return Response.json({ error: "Customer portal session is required" }, { status: 401 });
  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const body = shapeCustomerPortalMutationBody(
    await request.text(),
    customerPortalMutationCarriesSignature(path),
    {
      ip: forwardedFor || request.headers.get("x-real-ip") || undefined,
      userAgent: request.headers.get("user-agent") || undefined,
    },
  );
  if (body === null) {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }
  const upstreamPath = buildProxyPath(path);
  if (upstreamPath === null) return Response.json({ error: "Invalid proxy path" }, { status: 400 });
  const upstream = await fetch(`${BACKEND_API_URL}/api/v1/customer-portal/${upstreamPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-tradeos-portal-session": token,
    },
    body,
    cache: "no-store",
    signal: request.signal,
  });
  return new Response(upstream.body, { status: upstream.status, headers: portalResponseHeaders(upstream) });
}

type RouteParams = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return handle(request, (await params).path);
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  return handleMutation(request, (await params).path);
}
