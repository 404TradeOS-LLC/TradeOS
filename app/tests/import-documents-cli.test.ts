// import-documents CLI argument parsing (AIE-011, CodeRabbit round
// on PR #1280): a missing operand must never be filled by the next
// option token, and --dry-run must never combine with --withdraw
// (the dry-run promise is to write nothing).
import { parseArgs } from "../scripts/import-documents";

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const REV_ID = "22222222-2222-4222-8222-222222222222";

describe("import-documents parseArgs", () => {
  it("rejects a recognized option token as the --batch-id operand", () => {
    expect(() => parseArgs(["manifest.json", "--batch-id", "--dry-run"])).toThrow(
      "--batch-id needs a value"
    );
    expect(() => parseArgs(["manifest.json", "--batch-id", "--withdraw"])).toThrow(
      "--batch-id needs a value"
    );
    expect(() => parseArgs(["manifest.json", "--batch-id"])).toThrow("--batch-id needs a value");
  });

  it("accepts a normal batch id and keeps --dry-run separate from it", () => {
    const args = parseArgs(["manifest.json", "--batch-id", "batch-1", "--dry-run"]);
    expect(args.batchId).toBe("batch-1");
    expect(args.dryRun).toBe(true);
    expect(args.manifestPath).toBe("manifest.json");
  });

  it("accepts a value that merely starts with a hyphen when it is not a recognized option", () => {
    const args = parseArgs(["manifest.json", "--batch-id", "-weird-but-not-an-option"]);
    expect(args.batchId).toBe("-weird-but-not-an-option");
  });

  it("rejects --dry-run combined with --withdraw before any write can happen", () => {
    expect(() => parseArgs(["--withdraw", DOC_ID, REV_ID, "--dry-run"])).toThrow(
      "--dry-run cannot be combined with --withdraw"
    );
  });

  it("accepts an ordinary withdrawal and a manifest dry run unchanged", () => {
    const withdraw = parseArgs(["--withdraw", DOC_ID, REV_ID]);
    expect(withdraw.withdraw).toEqual({ documentId: DOC_ID, revisionId: REV_ID });
    expect(withdraw.dryRun).toBe(false);
    const dryRun = parseArgs(["manifest.json", "--dry-run"]);
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.manifestPath).toBe("manifest.json");
  });
});
