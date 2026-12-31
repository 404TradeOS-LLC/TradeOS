import test from "node:test";
import assert from "node:assert/strict";
import { buildProjectFileAccessUrl } from "./project-file-access.ts";

test("storage-backed project files use the authenticated same-origin proxy", () => {
  const accessUrl = buildProjectFileAccessUrl("project/one", {
    id: "file two",
    fileUrl: "https://storage.example/storage/v1/object/authenticated/project-files/private.pdf",
    storagePath: "projects/project-one/private.pdf",
  });

  assert.equal(accessUrl, "/api/project-files/project%2Fone/file%20two");
  assert.doesNotMatch(accessUrl, /storage\.example|authenticated\/project-files/);
});

test("legacy files without managed storage metadata preserve their saved URL", () => {
  const fileUrl = "https://legacy.example/customer-document.pdf";
  assert.equal(
    buildProjectFileAccessUrl("project-one", {
      id: "legacy-file",
      fileUrl,
      storagePath: null,
    }),
    fileUrl
  );
});

test("legacy bucket URLs are never rendered direct; they use the proxy (S075)", () => {
  for (const segment of ["public", "authenticated", "sign"]) {
    const accessUrl = buildProjectFileAccessUrl("11111111-1111-4111-8111-111111111111", {
      id: "22222222-2222-4222-8222-222222222222",
      fileUrl:
        `https://example.supabase.co/storage/v1/object/${segment}/project-files/` +
        "11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333-contract.pdf?token=secret",
      storagePath: null,
    });
    assert.equal(
      accessUrl,
      "/api/project-files/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222"
    );
    assert.doesNotMatch(accessUrl, /supabase\.co|token=/);
  }
});

test("legacy cross-project bucket URL still routes to the proxy, which fails closed (S075)", () => {
  const accessUrl = buildProjectFileAccessUrl("11111111-1111-4111-8111-111111111111", {
    id: "22222222-2222-4222-8222-222222222222",
    fileUrl:
      "https://example.supabase.co/storage/v1/object/public/project-files/" +
      "99999999-9999-4999-8999-999999999999/33333333-3333-4333-8333-333333333333-contract.pdf",
    storagePath: null,
  });
  assert.doesNotMatch(accessUrl, /supabase\.co|99999999/);
});
