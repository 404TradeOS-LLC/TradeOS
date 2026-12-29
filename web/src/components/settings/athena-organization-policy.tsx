"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ClientApiError, clientFetch } from "@/lib/clientApi";
import { parseWebResearchCapability } from "@/lib/athena-web-research";

const policyPath = "/api/v1/athena/organization-policy";

interface OrganizationPolicy {
  version: 1;
  revision: number;
  allowModelDrafts: boolean;
  // Q3 web research per-org opt-in (default OFF). Optional so an older
  // API response still parses; absent means off.
  allowWebResearch?: boolean;
}

async function fetchPolicy(init: RequestInit): Promise<OrganizationPolicy> {
  const policy = await clientFetch<OrganizationPolicy>(policyPath, init);
  if (policy?.version !== 1 || !Number.isSafeInteger(policy.revision) || policy.revision < 0 ||
      typeof policy.allowModelDrafts !== "boolean") {
    throw new Error("Unsupported Athena policy response.");
  }
  return policy;
}

export function AthenaOrganizationPolicy() {
  const [policy, setPolicy] = useState<OrganizationPolicy | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Dark gate: the web-research opt-in toggle renders only while the
  // ATHENA_WEB_RESEARCH_ENABLED capability is on.
  const [webResearchEnabled, setWebResearchEnabled] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetchPolicy({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setPolicy(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setErrorMessage("Athena organization policy could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    void clientFetch<unknown>("/api/v1/athena/capabilities", { signal: controller.signal })
      .then((capabilities) => {
        if (!controller.signal.aborted) setWebResearchEnabled(parseWebResearchCapability(capabilities));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [loadAttempt]);

  async function savePolicy(patch: { allowModelDrafts?: boolean; allowWebResearch?: boolean }) {
    if (!policy || saving) return;
    setErrorMessage("");
    setSaving(true);
    try {
      setPolicy(await fetchPolicy({
        method: "PATCH",
        body: JSON.stringify({
          version: 1,
          expectedRevision: policy.revision,
          allowModelDrafts: patch.allowModelDrafts ?? policy.allowModelDrafts,
          // Always send the current opt-in explicitly so toggling drafts
          // can never silently reset (or enable) web research.
          allowWebResearch: patch.allowWebResearch ?? policy.allowWebResearch ?? false,
        }),
      }));
    } catch (error) {
      if (error instanceof ClientApiError && error.status === 409) {
        setPolicy(null);
        setErrorMessage("Another administrator changed this policy. Reload it before saving.");
      } else {
        setErrorMessage("Athena organization policy could not be saved. Reload its current state before retrying.");
        setPolicy(null);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Organization policy</CardTitle>
        <CardDescription>Control model-backed drafts for everyone in this workspace. Deployment restrictions still apply.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {errorMessage ? <p className="text-sm text-destructive" role="alert">{errorMessage}</p> : null}
        <p className="text-sm text-muted-foreground" role="status">
          {loading ? "Loading policy…" : policy
            ? policy.allowModelDrafts ? "Drafts are allowed by organization policy." : "Drafts are paused for this organization."
            : "Policy status unavailable."}
        </p>
        {policy ? (
          <div className="space-y-3">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={saving}
              onClick={() => void savePolicy({ allowModelDrafts: !policy.allowModelDrafts })}
            >
              {saving ? "Saving…" : policy.allowModelDrafts ? "Pause model drafts" : "Allow model drafts"}
            </Button>
            {webResearchEnabled ? (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground" role="status">
                  {policy.allowWebResearch
                    ? "Web research on corpus miss is enabled for this organization. Findings are unverified reference data, expire in 30 days, and are capped at 25% of the daily Athena budget and 20 per day."
                    : "Web research on corpus miss is off for this organization (default). Enabling lets Athena research install specs, code rules, compatibility, and methods on the web when its corpus misses."}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={saving}
                  onClick={() => void savePolicy({ allowWebResearch: !(policy.allowWebResearch ?? false) })}
                >
                  {saving
                    ? "Saving…"
                    : policy.allowWebResearch
                      ? "Turn off web research"
                      : "Enable web research for this organization"}
                </Button>
              </div>
            ) : null}
          </div>
        ) : loading ? null : (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => {
            setErrorMessage("");
            setLoading(true);
            setLoadAttempt((attempt) => attempt + 1);
          }}>
            Reload policy
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
