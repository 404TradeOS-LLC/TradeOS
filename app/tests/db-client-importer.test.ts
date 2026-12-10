// Document importer client (AIE-011 §2, CodeRabbit round on PR
// #1280): the importer CLI needs its own database role via
// KNOWLEDGE_IMPORTER_DATABASE_URL, and must fail loudly without it
// — a silent fallback to the runtime role would defeat the
// separation. Constructing the client opens no connection, so these
// tests never touch a database.
import { basePrisma, getDocumentImporterClient } from "../db/client";

const IMPORTER_URL = "postgresql://tradeos_importer:secret@localhost:5432/tradeos?schema=public";

describe("getDocumentImporterClient", () => {
  const oldEnv = process.env.KNOWLEDGE_IMPORTER_DATABASE_URL;

  function clearCache(): void {
    delete (global as unknown as { documentImporterPrisma?: unknown }).documentImporterPrisma;
  }

  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    clearCache();
    if (oldEnv === undefined) delete process.env.KNOWLEDGE_IMPORTER_DATABASE_URL;
    else process.env.KNOWLEDGE_IMPORTER_DATABASE_URL = oldEnv;
  });

  it("throws a clear error when the importer database URL is not set", () => {
    delete process.env.KNOWLEDGE_IMPORTER_DATABASE_URL;
    expect(() => getDocumentImporterClient()).toThrow(/KNOWLEDGE_IMPORTER_DATABASE_URL is not set/);
  });

  it("returns a client distinct from the runtime role client, cached across calls", () => {
    process.env.KNOWLEDGE_IMPORTER_DATABASE_URL = IMPORTER_URL;
    const first = getDocumentImporterClient();
    const second = getDocumentImporterClient();
    expect(second).toBe(first);
    expect(first).not.toBe(basePrisma);
  });
});
