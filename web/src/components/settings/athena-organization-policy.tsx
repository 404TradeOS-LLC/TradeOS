"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ClientApiError, clientFetch } from "@/lib/clientApi";

const policyPath = "/api/v1/athena/organization-policy";

interface OrganizationPolicy {
  version: 1;
  revision: number;
  allowModelDrafts: boolean;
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
    return () => controller.abort();
  }, [loadAttempt]);

  async function savePolicy() {
    if (!policy || saving) return;
    setErrorMessage("");
    setSaving(true);
    try {
      setPolicy(await fetchPolicy({
        method: "PATCH",
        body: JSON.stringify({
          version: 1,
          expectedRevision: policy.revision,
          allowModelDrafts: !policy.allowModelDrafts,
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
          <Button type="button" variant="outline" disabled={saving} onClick={() => void savePolicy()}>
            {saving ? "Saving…" : policy.allowModelDrafts ? "Pause model drafts" : "Allow model drafts"}
          </Button>
        ) : loading ? null : (
          <Button type="button" variant="outline" onClick={() => {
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
