import { createHash } from "node:crypto";
import { preparePublication } from "../scripts/prepare-athena-publications";
import type * as sourceModule from "../scripts/athena-publications/sources";

const fixturePdf = "%PDF-1.5\nSynthetic publication fixture.";
const checkedAt = () => new Date("2026-12-09T00:00:00Z");

jest.mock("../scripts/athena-publications/sources", () => {
  const original = jest.requireActual<typeof sourceModule>("../scripts/athena-publications/sources");
  const { createHash: hash } = jest.requireActual<typeof import("node:crypto")>("node:crypto");
  return {
    publicationSources: original.publicationSources.map((source) => ({
      ...source,
      sourcePdfSha256: hash("sha256").update("%PDF-1.5\nSynthetic publication fixture.").digest("hex"),
    })),
  };
});

function pdfResponse(bytes = fixturePdf): Response {
  return new Response(bytes, { headers: { "content-type": "application/pdf" } });
}

describe("Athena publication intake", () => {
  it("prepares an unapproved OSHA text candidate against the pinned publisher URL", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<typeof fetch>>().mockResolvedValue(pdfResponse());
    const packet = await preparePublication("osha-3146", fetchImpl, checkedAt);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://www.osha.gov/sites/default/files/publications/OSHA3146.pdf",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(packet).toMatchObject({
      reviewStatus: "pending",
      rights: { disposition: "passage-review" },
      document: {
        authorityKind: "agency-guidance",
        sourcePdfSha256: createHash("sha256").update(fixturePdf).digest("hex"),
        sourceCheckedAt: "2026-12-09T00:00:00.000Z",
        passages: [{ sourceLocator: "Roofing Work on Low-Slope Roofs, printed p. 4" }],
      },
    });
    expect(packet).not.toHaveProperty("approvedBy");
    expect(packet.document).not.toHaveProperty("documentSha256");
    expect(JSON.stringify(packet)).not.toContain(fixturePdf);
  });

  it("keeps RedGard link-only", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<typeof fetch>>().mockResolvedValue(pdfResponse());
    const packet = await preparePublication("redgard-tds-104", fetchImpl, checkedAt);
    expect(packet).toMatchObject({
      reviewStatus: "pending",
      rights: { disposition: "link-only" },
      document: { authorityKind: "manufacturer-guidance", productKeys: ["redgard"], passages: [] },
    });
  });

  it("rejects an arbitrary URL without fetching it", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
    await expect(preparePublication("https://example.invalid/file.pdf", fetchImpl)).rejects.toThrow("Unknown publication key");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [() => new Response("error", { status: 403 }), "successful PDF response"],
    [() => pdfResponse("not a PDF"), "PDF signature"],
    [() => pdfResponse("%PDF-1.5\nchanged revision"), "Publisher PDF changed"],
    [() => pdfResponse("%PDF-" + "x".repeat(5 * 1024 * 1024)), "size limit"],
  ])("rejects invalid or changed publisher content %#", async (makeResponse, message) => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<typeof fetch>>().mockResolvedValue(makeResponse());
    await expect(preparePublication("osha-3146", fetchImpl, checkedAt)).rejects.toThrow(message);
  });
});
