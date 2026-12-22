import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// S055 reproduced truth defects: a voided contract rendered
// "Signed on Not recorded" in the customer portal (the signed else-branch
// ran for every terminal status) and "Awaiting customer signature" on the
// staff contract page. Both pages must present voided truthfully and keep
// the signed copy for signed contracts only.

const portalPage = new URL("./[contractId]/page.tsx", import.meta.url);
const staffPage = new URL(
  "../../(app)/projects/[id]/contracts/[contractId]/page.tsx",
  import.meta.url,
);

test("portal contract page renders voided copy instead of a signature claim", async () => {
  const source = await readFile(portalPage, "utf8");
  assert.match(source, /contract\.status === "voided"/);
  assert.match(source, /This contract was voided\. No signature is required\./);
  // The signed line stays, gated behind the non-voided terminal branch.
  assert.match(source, /Signed on \{formatDateTime\(contract\.signedAt\)\}/);
});

test("staff contract page completion status distinguishes voided from awaiting", async () => {
  const source = await readFile(staffPage, "utf8");
  assert.match(
    source,
    /contract\.status === "signed" \? "Signed and ready for invoicing" : contract\.status === "voided" \? "Voided — no signature required" : "Awaiting customer signature"/,
  );
});
