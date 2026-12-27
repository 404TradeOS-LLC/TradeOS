import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    "/athena/:path*",
    "/beta-readiness/:path*",
    "/brand-studio/:path*",
    "/costbook/:path*",
    "/customers/:path*",
    "/crm/:path*",
    "/dashboard/:path*",
    "/dispatch/:path*",
    "/estimates/:path*",
    "/finish-setup/:path*",
    "/field/:path*",
    "/onboarding/:path*",
    "/portal/:path*",
    "/projects/:path*",
    "/settings/:path*",
    "/team-time/:path*",
    "/api/team-time",
  ],
};
