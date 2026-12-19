import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isTeamTimeEnabled } from "@/lib/team-time-config";
import { createTeamTimePostHandler } from "@/lib/team-time-route";

export async function POST(request: NextRequest) {
  return createTeamTimePostHandler({
    isEnabled: isTeamTimeEnabled,
    env: process.env,
    getAccessToken: async () => {
      const supabase = await createClient();
      const { data: userData, error: userError } = await supabase.auth.getUser();
      // Audit finding 11: log the cause (never tokens); 401 shape unchanged.
      if (userError && userError.name !== "AuthSessionMissingError") {
        console.error("team-time: supabase.auth.getUser failed", userError);
      }
      if (userError || !userData.user) return null;
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError && sessionError.name !== "AuthSessionMissingError") {
        console.error("team-time: supabase.auth.getSession failed", sessionError);
      }
      const session = sessionData.session;
      if (sessionError || !session || session.user.id !== userData.user.id) return null;
      return session.access_token;
    },
  })(request);
}
