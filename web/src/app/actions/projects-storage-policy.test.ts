import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as projectFileStorage from "../../lib/projectFileStorage.ts";
import * as uploadBatch from "../../lib/project-document-upload-batch.ts";
import { hasPermission } from "../../../../app/domain/contracts.ts";

// Suite B app-layer companion (behavioral): foreign and read-only
// (technician: crm.read without crm.write) project-document upload/delete
// calls must be refused before any service-role Storage touch. Permission
// checks use the real domain contracts. Complements the source-order
// assertions in projects.test.ts.

const PROJECT = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";
const OBJECT = "33333333-3333-4333-8333-333333333333";
const storagePath = `${PROJECT}/${OBJECT}-contract.pdf`;

class RedirectSignal extends Error {
  url: string;
  constructor(url: string) {
    super(`redirect:${url}`);
    this.url = url;
  }
}

async function loadActions(input: {
  token: string | null;
  role: string;
  listDeny?: boolean;
  deleteDeny?: boolean;
}) {
  const source = await readFile(new URL("./projects.ts", import.meta.url), "utf8");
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
    exports, FormData, File, Blob, encodeURIComponent, crypto,
    console: { error: () => {}, warn: () => {} },
    require(specifier: string) {
      switch (specifier) {
        case "next/navigation":
          return { redirect: (url: string) => { throw new RedirectSignal(url); } };
        case "next/cache":
          return { revalidatePath: () => {} };
        case "@/lib/projectFileStorage":
          return projectFileStorage;
        case "@/lib/projectFileStorageWorkflow":
          return projectFileStorage;
        case "@/lib/project-document-upload-batch":
          return uploadBatch;
        case "@/domain":
          return { hasPermission };
        case "@/lib/session":
          return { getSessionToken: async () => input.token };
        case "@/lib/storage":
          return {
            PROJECT_FILES_BUCKET: "project-files",
            isPublicStorageBucket: () => false,
            buildStorageObjectUrl: (bucket: string, key: string) =>
              `https://storage.example/storage/v1/object/authenticated/${bucket}/${key}`,
          };
        case "@/lib/api":
          return {
            ApiClientError: FakeApiClientError,
            getOrganizationSettings: async () => ({ currentRole: input.role }),
            apiFetch: async (url: string, options: { method?: string } = {}) => {
              const method = options.method ?? "GET";
              calls.push(`api:${method}:${url}`);
              if (method === "GET" && input.listDeny) {
                throw new FakeApiClientError("Not found", 404);
              }
              if (method === "DELETE" && input.deleteDeny) {
                throw new FakeApiClientError("Forbidden", 403);
              }
              if (method === "GET") return [{ id: FILE, storagePath }];
              return {};
            },
          };
        case "@/lib/supabase/admin":
          return {
            createSupabaseAdminClient: () => {
              calls.push("storage-admin");
              return { storage: { from: (bucket: string) => {
                calls.push("bucket:" + bucket);
                return {
                  upload: async (key: string) => {
                    calls.push("upload:" + key);
                    return { error: null };
                  },
                  remove: async (keys: string[]) => {
                    calls.push("remove:" + keys.join(","));
                    return { error: null };
                  },
                };
              } } };
            },
          };
        case "@/lib/universal-create":
          return {};
        case "./customers":
          return {};
        case "@/lib/site-visit-photo-upload":
          return {
            isAcceptedSiteVisitPhotoType: () => true,
            MAX_SITE_VISIT_PHOTO_UPLOAD_BYTES: 4 * 1024 * 1024,
          };
        case "@/lib/site-visit-scheduling":
          return { parseZonedDateTimeLocal: () => null };
        case "@/lib/action-errors":
          return {
            actionErrorMessage: (err: unknown) =>
              err instanceof Error ? err.message : "Upload failed.",
            logActionError: () => {},
          };
        default:
          throw new Error("Unexpected projects action dependency: " + specifier);
      }
    },
  });
  return {
    calls,
    upload: exports.uploadProjectDocumentAction as (
      prev: undefined,
      formData: FormData,
    ) => Promise<{ error?: string; uploadMessage?: string } | undefined>,
    deleteFile: exports.deleteProjectFileAction as (formData: FormData) => Promise<void>,
  };
}

function uploadFormData(): FormData {
  const formData = new FormData();
  formData.set("projectId", PROJECT);
  formData.set("fileType", "document");
  formData.append("file", new File(["%PDF-1"], "contract.pdf", { type: "application/pdf" }));
  return formData;
}

function deleteFormData(): FormData {
  const formData = new FormData();
  formData.set("projectId", PROJECT);
  formData.set("fileId", FILE);
  return formData;
}

test("technician (crm.read, no crm.write) document upload is refused before Storage", async () => {
  const actions = await loadActions({ token: "auth", role: "technician" });
  const result = await actions.upload(undefined, uploadFormData());
  assert.match(result?.error ?? "", /do not have permission to upload/);
  assert.equal(actions.calls.includes("storage-admin"), false);
});

test("foreign project document upload (API list 404) never reaches Storage", async () => {
  const actions = await loadActions({ token: "auth", role: "admin", listDeny: true });
  const result = await actions.upload(undefined, uploadFormData());
  assert.ok(result?.error, "upload must surface the authorization failure");
  assert.equal(actions.calls.includes("storage-admin"), false);
});

test("unauthenticated document upload never reaches API or Storage", async () => {
  const actions = await loadActions({ token: null, role: "admin" });
  const result = await actions.upload(undefined, uploadFormData());
  assert.equal(result?.error, "Authentication is required.");
  assert.deepEqual(actions.calls, []);
});

test("crm.write role upload proceeds to the pinned bucket under the project namespace", async () => {
  const actions = await loadActions({ token: "auth", role: "dispatcher" });
  const result = await actions.upload(undefined, uploadFormData());
  assert.equal(result?.error, undefined);
  assert.ok(actions.calls.includes("bucket:project-files"));
  assert.ok(actions.calls.some((call) => call.startsWith(`upload:${PROJECT}/`)));
});

test("read-only delete (metadata DELETE 403) never reaches Storage remove", async () => {
  const actions = await loadActions({ token: "auth", role: "technician", deleteDeny: true });
  await assert.rejects(actions.deleteFile(deleteFormData()));
  assert.equal(actions.calls.includes("storage-admin"), false);
});

test("foreign project delete (API list 404) never reaches Storage remove", async () => {
  const actions = await loadActions({ token: "auth", role: "admin", listDeny: true });
  await assert.rejects(actions.deleteFile(deleteFormData()));
  assert.equal(actions.calls.includes("storage-admin"), false);
});

test("authorized delete removes metadata first, then the exact storage object", async () => {
  const actions = await loadActions({ token: "auth", role: "admin" });
  await assert.rejects(actions.deleteFile(deleteFormData()), RedirectSignal);
  const metadataIndex = actions.calls.findIndex((call) => call.startsWith("api:DELETE:"));
  const removeIndex = actions.calls.findIndex((call) => call === `remove:${storagePath}`);
  assert.ok(metadataIndex !== -1 && removeIndex !== -1);
  assert.ok(metadataIndex < removeIndex, "metadata authorization must precede Storage remove");
});
