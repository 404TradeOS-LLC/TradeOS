import type { Metadata } from "next";
import { AthenaWorkspace } from "@/components/athena/athena-workspace";
import { AthenaWebResearchPanel } from "@/components/athena/athena-web-research-panel";
import { getAthenaEstimateHandoffAuth } from "@/lib/athena-estimate-handoff-auth";
import { getCachedAthenaCapabilities } from "@/lib/cached-org-reads";
import { getSessionToken } from "@/lib/session";
import type { AthenaSelectedScope } from "@/lib/athena-client";

export const metadata: Metadata = {
  title: "Athena | TradeOS",
  description: "TradeOS intelligence workspace for understanding, drafting, and acting on real contractor work through authenticated domain tools.",
};

type SearchParamValue = string | string[] | undefined;

interface AthenaWorkspaceSearchParams {
  customerId?: SearchParamValue;
  projectId?: SearchParamValue;
  jobId?: SearchParamValue;
  estimateId?: SearchParamValue;
  invoiceId?: SearchParamValue;
  page?: SearchParamValue;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstQueryValue(value: SearchParamValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function validUuid(value: SearchParamValue) {
  const normalized = firstQueryValue(value);
  return normalized && UUID_PATTERN.test(normalized) ? normalized : undefined;
}

function buildSelectedScope(query: AthenaWorkspaceSearchParams): AthenaSelectedScope | undefined {
  const page = firstQueryValue(query.page)?.trim().slice(0, 200) || undefined;
  const selectedScope: AthenaSelectedScope = {
    customerId: validUuid(query.customerId),
    projectId: validUuid(query.projectId),
    jobId: validUuid(query.jobId),
    estimateId: validUuid(query.estimateId),
    invoiceId: validUuid(query.invoiceId),
    page,
  };

  return Object.values(selectedScope).some(Boolean) ? selectedScope : undefined;
}

export default async function AthenaPage({ searchParams }: { searchParams: Promise<AthenaWorkspaceSearchParams> }) {
  const [query, handoff, token] = await Promise.all([searchParams, getAthenaEstimateHandoffAuth(), getSessionToken()]);
  // Talk-through affordance is capability-gated and fails closed:
  // ATHENA_TALKTHROUGH_ESTIMATE_ENABLED defaults OFF, so the toggle
  // does not render until the environment enables it.
  const capabilities = token
    ? await getCachedAthenaCapabilities(token).catch(() => null)
    : null;
  return (
    <div data-tour="tour-athena-scope">
      <AthenaWorkspace
        key={handoff.identity ?? "no-estimate-handoff"}
        selectedScope={buildSelectedScope(query)}
        estimateHandoffIdentity={handoff.identity}
        canCreateEstimate={handoff.canCreateEstimate}
        talkthroughEnabled={capabilities?.transport?.talkthroughEstimateEnabled === true}
        manualDiscountEnabled={capabilities?.transport?.manualDiscountEnabled === true}
        trustRailEnabled={capabilities?.transport?.trustRailEnabled === true}
      />
      {/* Q3 web research (Slice S-C): renders nothing while the
          ATHENA_WEB_RESEARCH_ENABLED capability is off. */}
      <div className="mx-auto w-full max-w-5xl px-4 pb-8">
        <AthenaWebResearchPanel />
      </div>
    </div>
  );
}
