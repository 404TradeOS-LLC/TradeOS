import "dotenv/config";
import { readFileSync } from "node:fs";
import { getDocumentImporterClient } from "../db/client";
import {
  DocumentImportError,
  publishDocumentManifest,
  validateDocumentManifest,
  withdrawDocumentRevision,
} from "../modules/knowledge-runtime/documentImporter";

/**
 * Document importer CLI (AIE-011 design §3).
 *
 * Publishes a reviewer-approved manifest into
 * `knowledge_document_passage`, or withdraws one revision. The
 * manifest file is the input; producing it from an archive (DOE zip,
 * Indiana/OSHA zip) is a separate reviewer-owned step — this script
 * never imports an archive directly and never invents a manifest.
 *
 * Usage:
 *   npx ts-node scripts/import-documents.ts <manifest.json> [--dry-run] [--batch-id <id>]
 *   npx ts-node scripts/import-documents.ts --withdraw <documentId> <revisionId>
 *
 * - `--dry-run` runs the offline validation only and writes nothing.
 * - `--withdraw` marks one revision withdrawn (never deletes; never
 *   resurrects a superseded revision).
 *
 * Writes (publish and withdraw) run on a dedicated importer database
 * role via `KNOWLEDGE_IMPORTER_DATABASE_URL` (AIE-011 §2, CodeRabbit
 * round on PR #1280) — never on the request runtime role, which has
 * no effective mutation grants on `knowledge_document_passage` once
 * provisioned. The variable is read only when a write is actually
 * attempted, so `--dry-run` validation works without it; a write
 * without it fails loudly instead of silently falling back to the
 * runtime role. Provision the importer role first — see
 * `app/scripts/sql/provision-app-role.sql` for the operator step.
 *
 * Stdout carries exactly one JSON report line (counts and digests
 * only — no passage content). Progress lines go to stderr.
 * Exit codes: 0 succeeded (or dry-run valid), 1 failed,
 * 2 quarantined (manifest rejected by the dry run, nothing written).
 */
/**
 * Recognized option tokens: a missing operand must never be filled
 * by the next option (`manifest.json --batch-id --dry-run` must not
 * publish with batch id "--dry-run" and dry-run off). Values that
 * merely start with "-" but are not recognized options are still
 * accepted as operands.
 */
const OPTION_TOKENS = new Set(["--dry-run", "--batch-id", "--withdraw"]);

export function parseArgs(argv: string[]): {
  manifestPath?: string;
  dryRun: boolean;
  batchId?: string;
  withdraw?: { documentId: string; revisionId: string };
} {
  const args: { manifestPath?: string; dryRun: boolean; batchId?: string; withdraw?: { documentId: string; revisionId: string } } = {
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--batch-id") {
      const value = argv[++i];
      if (!value || OPTION_TOKENS.has(value)) {
        throw new Error("invalid_import_arguments: --batch-id needs a value");
      }
      args.batchId = value;
    } else if (arg === "--withdraw") {
      const documentId = argv[++i];
      const revisionId = argv[++i];
      if (!documentId || !revisionId) {
        throw new Error("invalid_import_arguments: --withdraw needs <documentId> <revisionId>");
      }
      args.withdraw = { documentId, revisionId };
    } else if (!arg.startsWith("-") && !args.manifestPath) {
      args.manifestPath = arg;
    } else {
      throw new Error(`invalid_import_arguments: unexpected argument ${arg}`);
    }
  }
  // --dry-run promises to write nothing; --withdraw writes. Reject
  // the combination here, before main() can commit the withdrawal.
  if (args.withdraw && args.dryRun) {
    throw new Error("invalid_import_arguments: --dry-run cannot be combined with --withdraw");
  }
  return args;
}

async function main(): Promise<number> {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`import-documents: ${(error as Error).message}`);
    console.error(
      "usage: npx ts-node scripts/import-documents.ts <manifest.json> [--dry-run] [--batch-id <id>] | --withdraw <documentId> <revisionId>",
    );
    return 1;
  }

  // Writes run on the dedicated importer role (see the header
  // comment); the client is resolved lazily so --dry-run validation
  // never needs the variable and never opens a connection.
  let importerPrisma: ReturnType<typeof getDocumentImporterClient> | undefined;
  try {
    if (args.withdraw) {
      importerPrisma = getDocumentImporterClient();
      const result = await withdrawDocumentRevision(importerPrisma, args.withdraw);
      console.log(JSON.stringify({ mode: "withdraw", ...result }));
      return 0;
    }
    if (!args.manifestPath) {
      console.error("import-documents: a manifest path is required (or --withdraw)");
      return 1;
    }
    const raw = readFileSync(args.manifestPath, "utf8");
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      console.error(`import-documents: ${args.manifestPath} is not valid JSON`);
      return 1;
    }
    const validation = validateDocumentManifest(input);
    if (!validation.ok) {
      console.error(
        `import-documents: manifest quarantined (${validation.reason}): ${validation.details.join(" | ")}`,
      );
      console.log(
        JSON.stringify({ mode: "import", status: "quarantined", reason: validation.reason }),
      );
      return 2;
    }
    console.error(
      `import-documents: manifest valid — digest ${validation.digest.slice(0, 16)}…, ${validation.documentCount} documents, ${validation.passageCount} passages`,
    );
    if (args.dryRun) {
      console.log(JSON.stringify({ mode: "import", status: "dry-run-valid", ...validation }));
      return 0;
    }
    importerPrisma = getDocumentImporterClient();
    const result = await publishDocumentManifest(importerPrisma, input, { batchId: args.batchId });
    console.log(JSON.stringify({ mode: "import", status: "published", ...result }));
    return 0;
  } catch (error) {
    if (error instanceof DocumentImportError) {
      console.error(`import-documents: ${error.reason}: ${error.message}`);
      console.log(JSON.stringify({ mode: "import", status: "failed", reason: error.reason }));
      return 1;
    }
    console.error(`import-documents: ${(error as Error).message}`);
    return 1;
  } finally {
    await importerPrisma?.$disconnect().catch(() => undefined);
  }
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(`import-documents: ${(error as Error).message}`);
      process.exit(1);
    });
}
