import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as projectFileStorage from "../../../../../lib/projectFileStorage.ts";
import * as storageVisibility from "../../../../../lib/storage-visibility.ts";

// Suite B app-layer companion: foreign / unauthenticated calls to the
// project-files proxy must 401/404 before any service-role Storage touch.
// Same vm-load pattern as the job-expense-receipts route tests.

// Legacy bucket URLs resolve only against this deployment's configured
// Supabase origin (S075); the legacy fixtures below use example.supabase.co.
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";
const OBJECT = "33333333-3333-4333-8333-333333333333";
const storagePath = `${PROJECT}/${OBJECT}-contract.pdf`;

async function loadRoute(input: {
  token: string | null;
  deny?: boolean;
  files?: Array<Record<string, unknown>>;
}) {
  const source = await readFile(new URL("./route.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls: string[] = [];
  const exports: Record<string, unknown> = {};
  class FakeApiClientError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  vm.runInNewContext(compiled, {
    exports, Response, Request, Blob, encodeURIComponent,
    console: { error: () => {} },
    require(specifier: string) {
      if (specifier === "@/lib/projectFileStorage") return projectFileStorage;
      if (specifier === "@/lib/storage-visibility") return storageVisibility;
      if (specifier === "@/lib/session") return { getSessionToken: async () => input.token };
      if (specifier === "@/lib/api") return {
        ApiClientError: FakeApiClientError,
        getProject: async (_token: string, projectId: string) => {
          calls.push("api:getProject:" + projectId);
          if (input.deny) throw new FakeApiClientError("Not found", 404);
          return {
            id: PROJECT,
            projectFiles: input.files ?? [
              { id: FILE, storagePath, fileType: "document", fileName: "contract.pdf" },
            ],
          };
        },
      };
      if (specifier === "@/lib/supabase/admin") return {
        createSupabaseAdminClient: () => {
          calls.push("storage-admin");
          return { storage: { from: (bucket: string) => {
            calls.push("bucket:" + bucket);
            return { download: async (key: string) => {
              calls.push("download:" + key);
              return { data: new Blob(["%PDF-1"], { type: "application/pdf" }), error: null };
            } };
          } } };
        },
      };
      throw new Error("Unexpected project-files route dependency: " + specifier);
    },
  });
  const GET = exports.GET as (
    request: Request,
    context: { params: Promise<{ projectId: string; fileId: string }> },
  ) => Promise<Response>;
  return {
    calls,
    get: (fileId = FILE) => GET(new Request("https://tradeos.example/file"), {
      params: Promise.resolve({ projectId: PROJECT, fileId }),
    }),
  };
}

test("unauthenticated project-file request never reads API or Storage", async () => {
  const route = await loadRoute({ token: null });
  const result = await route.get();
  assert.equal(result.status, 401);
  assert.deepEqual(route.calls, []);
});

test("foreign project (API 404) never reaches privileged Storage", async () => {
  const route = await loadRoute({ token: "auth", deny: true });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("file id outside the authorized project never reaches Storage", async () => {
  const route = await loadRoute({ token: "auth" });
  const result = await route.get("99999999-9999-4999-8999-999999999999");
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("unpinned storage path (other project namespace) never reaches Storage", async () => {
  const route = await loadRoute({
    token: "auth",
    files: [{
      id: FILE,
      storagePath: `99999999-9999-4999-8999-999999999999/${OBJECT}-contract.pdf`,
      fileType: "document",
      fileName: "contract.pdf",
    }],
  });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("authorized project file downloads from the exact pinned path, private no-store", async () => {
  const route = await loadRoute({ token: "auth" });
  const result = await route.get();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.ok(route.calls.includes("bucket:project-files"));
  assert.ok(route.calls.includes("download:" + storagePath));
});

test("legacy same-project bucket record serves the exact derived path via proxy (S075)", async () => {
  const route = await loadRoute({
    token: "auth",
    files: [{
      id: FILE,
      storagePath: null,
      fileUrl: `https://example.supabase.co/storage/v1/object/public/project-files/${storagePath}`,
      fileType: "document",
      fileName: "contract.pdf",
    }],
  });
  const result = await route.get();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.ok(route.calls.includes("download:" + storagePath));
});

test("legacy cross-project bucket record never reaches Storage (S075)", async () => {
  const route = await loadRoute({
    token: "auth",
    files: [{
      id: FILE,
      storagePath: null,
      fileUrl:
        "https://example.supabase.co/storage/v1/object/public/project-files/" +
        `99999999-9999-4999-8999-999999999999/${OBJECT}-contract.pdf`,
      fileType: "document",
      fileName: "contract.pdf",
    }],
  });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("legacy bucket record on an untrusted host never reaches Storage (S075)", async () => {
  const route = await loadRoute({
    token: "auth",
    files: [{
      id: FILE,
      storagePath: null,
      fileUrl: `https://evil.example/storage/v1/object/public/project-files/${storagePath}`,
      fileType: "document",
      fileName: "contract.pdf",
    }],
  });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("external legacy record is not served by the proxy (S075)", async () => {
  const route = await loadRoute({
    token: "auth",
    files: [{
      id: FILE,
      storagePath: null,
      fileUrl: "https://legacy.example/customer-document.pdf",
      fileType: "document",
      fileName: "contract.pdf",
    }],
  });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});

test("legacy bucket record from another Supabase project never reaches Storage (S075)", async () => {
  const route = await loadRoute({
    token: "auth",
    files: [{
      id: FILE,
      storagePath: null,
      fileUrl: `https://otherproject.supabase.co/storage/v1/object/public/project-files/${storagePath}`,
      fileType: "document",
      fileName: "contract.pdf",
    }],
  });
  const result = await route.get();
  assert.equal(result.status, 404);
  assert.equal(route.calls.includes("storage-admin"), false);
});
