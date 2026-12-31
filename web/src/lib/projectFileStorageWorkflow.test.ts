import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanupUploadedProjectFileAfterMetadataFailure,
  deleteAuthorizedProjectFileStorage,
} from "./projectFileStorage.ts";

// Legacy bucket URLs resolve only against this deployment's configured
// Supabase origin (S075); the legacy fixtures below use example.supabase.co.
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const FILE_ID = "22222222-2222-4222-8222-222222222222";
const OBJECT_ID = "33333333-3333-4333-8333-333333333333";
const STORAGE_PATH = `${PROJECT_ID}/${OBJECT_ID}-scope.pdf`;

test("confirmed metadata persistence preserves an uploaded storage object", async () => {
  let removed = false;
  const result = await cleanupUploadedProjectFileAfterMetadataFailure({
    projectId: PROJECT_ID,
    storagePath: STORAGE_PATH,
    listProjectFiles: async () => [{ id: FILE_ID, storagePath: STORAGE_PATH }],
    removeStorage: async () => {
      removed = true;
    },
  });

  assert.deepEqual(result, { removed: false, reason: "persisted" });
  assert.equal(removed, false);
});

test("ambiguous reconciliation failure preserves an uploaded storage object", async () => {
  let removed = false;
  const result = await cleanupUploadedProjectFileAfterMetadataFailure({
    projectId: PROJECT_ID,
    storagePath: STORAGE_PATH,
    listProjectFiles: async () => {
      throw new Error("upstream response lost");
    },
    removeStorage: async () => {
      removed = true;
    },
  });

  assert.deepEqual(result, { removed: false, reason: "ambiguous" });
  assert.equal(removed, false);
});

test("an immediate empty metadata list remains ambiguous while create may still commit", async () => {
  const calls: string[] = [];
  const result = await cleanupUploadedProjectFileAfterMetadataFailure({
    projectId: PROJECT_ID,
    storagePath: STORAGE_PATH,
    listProjectFiles: async () => {
      calls.push("list");
      return [];
    },
    removeStorage: async (storagePath) => {
      calls.push(`remove:${storagePath}`);
    },
  });

  assert.deepEqual(result, { removed: false, reason: "ambiguous" });
  assert.deepEqual(calls, ["list"]);
});

test("missing authoritative file metadata blocks delete and storage side effects", async () => {
  const calls: string[] = [];
  await assert.rejects(
    deleteAuthorizedProjectFileStorage({
      projectId: PROJECT_ID,
      fileId: FILE_ID,
      listProjectFiles: async () => {
        calls.push("list");
        return [];
      },
      deleteMetadata: async () => {
        calls.push("delete");
      },
      removeStorage: async () => {
        calls.push("remove");
      },
    }),
    /Project file not found/
  );
  assert.deepEqual(calls, ["list"]);
});

test("unauthorized backend deletion blocks storage removal", async () => {
  const calls: string[] = [];
  await assert.rejects(
    deleteAuthorizedProjectFileStorage({
      projectId: PROJECT_ID,
      fileId: FILE_ID,
      listProjectFiles: async () => {
        calls.push("list");
        return [{ id: FILE_ID, storagePath: STORAGE_PATH }];
      },
      deleteMetadata: async () => {
        calls.push("delete");
        throw new Error("forbidden");
      },
      removeStorage: async () => {
        calls.push("remove");
      },
    }),
    /forbidden/
  );
  assert.deepEqual(calls, ["list", "delete"]);
});

test("successful deletion authorizes metadata before storage cleanup", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => {
      calls.push("list");
      return [{ id: FILE_ID, storagePath: STORAGE_PATH }];
    },
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async (storagePath) => {
      calls.push(`remove:${storagePath}`);
    },
  });

  assert.deepEqual(result, { removed: true, reason: "removed" });
  assert.deepEqual(calls, ["list", "delete", `remove:${STORAGE_PATH}`]);
});

test("cleanup failure after metadata deletion reports partial deletion, not failure", async () => {
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  let result;
  try {
    result = await deleteAuthorizedProjectFileStorage({
      projectId: PROJECT_ID,
      fileId: FILE_ID,
      listProjectFiles: async () => [{ id: FILE_ID, storagePath: STORAGE_PATH }],
      deleteMetadata: async () => {},
      removeStorage: async () => {
        throw new Error("storage unavailable");
      },
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(result, { removed: false, reason: "cleanup-failed" });
  // Diagnostics keep the cause and object path for orphan reconciliation.
  assert.deepEqual(warnings, [[
    "storage cleanup failed after metadata deletion",
    { storagePath: STORAGE_PATH, message: "storage unavailable" },
  ]]);
});

test("unexpected storage path is never removed after authorized metadata deletion", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{ id: FILE_ID, storagePath: "other/project.pdf" }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async () => {
      calls.push("remove");
    },
  });

  assert.deepEqual(result, { removed: false, reason: "unexpected-path" });
  assert.deepEqual(calls, ["delete"]);
});

const LEGACY_BUCKET_URL =
  `https://example.supabase.co/storage/v1/object/public/project-files/${STORAGE_PATH}`;

test("legacy bucket record delete removes metadata, then the exact derived object (S075)", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{ id: FILE_ID, storagePath: null, fileUrl: LEGACY_BUCKET_URL }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async (storagePath) => {
      calls.push(`remove:${storagePath}`);
    },
  });

  assert.deepEqual(result, { removed: true, reason: "removed" });
  assert.deepEqual(calls, ["delete", `remove:${STORAGE_PATH}`]);
});

test("legacy cross-project bucket record is never removed (S075)", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{
      id: FILE_ID,
      storagePath: null,
      fileUrl:
        "https://example.supabase.co/storage/v1/object/public/project-files/" +
        `99999999-9999-4999-8999-999999999999/${OBJECT_ID}-scope.pdf`,
    }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async () => {
      calls.push("remove");
    },
  });

  assert.deepEqual(result, { removed: false, reason: "unexpected-path" });
  assert.deepEqual(calls, ["delete"]);
});

test("legacy bucket record on an untrusted host is never removed (S075)", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{
      id: FILE_ID,
      storagePath: null,
      fileUrl: `https://evil.example/storage/v1/object/public/project-files/${STORAGE_PATH}`,
    }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async () => {
      calls.push("remove");
    },
  });

  assert.deepEqual(result, { removed: false, reason: "unexpected-path" });
  assert.deepEqual(calls, ["delete"]);
});

test("external legacy record delete has no storage object to remove (S075)", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{
      id: FILE_ID,
      storagePath: null,
      fileUrl: "https://legacy.example/customer-document.pdf",
    }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async () => {
      calls.push("remove");
    },
  });

  assert.deepEqual(result, { removed: false, reason: "no-storage-path" });
  assert.deepEqual(calls, ["delete"]);
});

test("cross-project generated storagePath is never removed (S075)", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{
      id: FILE_ID,
      storagePath: `99999999-9999-4999-8999-999999999999/${OBJECT_ID}-scope.pdf`,
    }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async () => {
      calls.push("remove");
    },
  });

  assert.deepEqual(result, { removed: false, reason: "unexpected-path" });
  assert.deepEqual(calls, ["delete"]);
});

test("legacy bucket record from another Supabase project is never removed (S075)", async () => {
  const calls: string[] = [];
  const result = await deleteAuthorizedProjectFileStorage({
    projectId: PROJECT_ID,
    fileId: FILE_ID,
    listProjectFiles: async () => [{
      id: FILE_ID,
      storagePath: null,
      fileUrl: `https://otherproject.supabase.co/storage/v1/object/public/project-files/${STORAGE_PATH}`,
    }],
    deleteMetadata: async () => {
      calls.push("delete");
    },
    removeStorage: async () => {
      calls.push("remove");
    },
  });

  assert.deepEqual(result, { removed: false, reason: "unexpected-path" });
  assert.deepEqual(calls, ["delete"]);
});
