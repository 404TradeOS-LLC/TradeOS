import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { projectMessagingEnabled } from "./project-messaging.ts";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("in-app messaging is dark unless explicitly enabled", () => {
  assert.equal(projectMessagingEnabled({}), false);
  assert.equal(projectMessagingEnabled({ PROJECT_MESSAGING_ENABLED: "false" }), false);
  assert.equal(projectMessagingEnabled({ PROJECT_MESSAGING_ENABLED: "1" }), false);
  assert.equal(projectMessagingEnabled({ PROJECT_MESSAGING_ENABLED: "true" }), true);
});

test("staff and portal surfaces render the thread only behind the flag", async () => {
  const projectPage = await readSource("../app/(app)/projects/[id]/page.tsx");
  const portalPage = await readSource("../app/customer-portal/projects/[id]/page.tsx");
  const leadOverview = await readSource("../components/projects/lead-overview.tsx");

  assert.match(projectPage, /projectMessagingEnabled\(\)/);
  assert.match(projectPage, /listProjectMessages\(token \?\? "", id\)\.catch\(\(\) => null\)/);
  assert.match(projectPage, /messageThread=\{messageThread\}/);
  assert.match(portalPage, /projectMessagingEnabled\(\)/);
  assert.match(portalPage, /listPortalProjectMessages\(id\)\.catch\(\(\) => null\)/);
  // Dark copy stays truthful while the flag is off.
  assert.match(
    portalPage,
    /Messaging, project progress\/photos, schedule updates, customer change-order approval, and Pay Now are not current public portal capabilities/
  );
  assert.match(leadOverview, /messageThread \? \(/);
});

test("thread copy never claims email or text delivery", async () => {
  const panel = await readSource("../components/projects/project-message-thread.tsx");
  assert.match(panel, /no email or text is sent yet/);
  assert.doesNotMatch(panel, /we('ll| will) (email|text)/i);
});

test("send actions use the right session on each side", async () => {
  const staffActions = await readSource("../app/actions/projects.ts");
  const portalActions = await readSource("../app/actions/customer-portal.ts");
  assert.match(staffActions, /sendProjectMessageAction[\s\S]{0,600}\/api\/v1\/projects\/\$\{id\}\/messages/);
  assert.match(
    portalActions,
    /sendPortalProjectMessageAction[\s\S]{0,600}customerPortalApiFetch\(`\/api\/v1\/customer-portal\/projects\/\$\{id\}\/messages`/
  );
});
