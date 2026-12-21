import test from "node:test";
import assert from "node:assert/strict";
import {
  runDocumentUploadBatch,
  summarizeDocumentUploadResults,
} from "./project-document-upload-batch.ts";

function fakeFile(name: string) {
  return { name };
}

test("batch upload attaches several files in one pass with a result per file", async () => {
  const uploaded: string[] = [];
  const results = await runDocumentUploadBatch(
    [fakeFile("front.jpg"), fakeFile("roof.png"), fakeFile("permit.pdf")],
    {
      authorize: async () => {},
      uploadOne: async (file) => {
        uploaded.push(file.name);
      },
      describeError: () => "failed",
    },
  );

  assert.deepEqual(uploaded, ["front.jpg", "roof.png", "permit.pdf"]);
  assert.deepEqual(results, [
    { fileName: "front.jpg", status: "uploaded" },
    { fileName: "roof.png", status: "uploaded" },
    { fileName: "permit.pdf", status: "uploaded" },
  ]);
  assert.equal(summarizeDocumentUploadResults(results).message, "3 documents uploaded.");
});

test("a failing file is reported without hiding or stopping the successes", async () => {
  const attempted: string[] = [];
  const results = await runDocumentUploadBatch(
    [fakeFile("ok-1.jpg"), fakeFile("too-big.pdf"), fakeFile("ok-2.jpg")],
    {
      authorize: async () => {},
      uploadOne: async (file) => {
        attempted.push(file.name);
        if (file.name === "too-big.pdf") throw new Error("Each document must be 12MB or smaller.");
      },
      describeError: (error) => (error instanceof Error ? error.message : "failed"),
    },
  );

  assert.deepEqual(attempted, ["ok-1.jpg", "too-big.pdf", "ok-2.jpg"]);
  assert.deepEqual(results, [
    { fileName: "ok-1.jpg", status: "uploaded" },
    { fileName: "too-big.pdf", status: "failed", error: "Each document must be 12MB or smaller." },
    { fileName: "ok-2.jpg", status: "uploaded" },
  ]);
  const summary = summarizeDocumentUploadResults(results);
  assert.equal(summary.uploaded, 2);
  assert.equal(summary.failed, 1);
  assert.match(summary.message, /2 of 3 documents uploaded\. 1 failed/);
});

test("single-file upload still works through the batch path", async () => {
  const results = await runDocumentUploadBatch([fakeFile("only.pdf")], {
    authorize: async () => {},
    uploadOne: async () => {},
    describeError: () => "failed",
  });

  assert.deepEqual(results, [{ fileName: "only.pdf", status: "uploaded" }]);
  assert.equal(summarizeDocumentUploadResults(results).message, "1 document uploaded.");
});

test("unauthorized or cross-tenant authorization refusal uploads nothing", async () => {
  let uploadAttempts = 0;
  await assert.rejects(
    runDocumentUploadBatch([fakeFile("a.jpg"), fakeFile("b.pdf")], {
      authorize: async () => {
        throw new Error("Project not found.");
      },
      uploadOne: async () => {
        uploadAttempts += 1;
      },
      describeError: () => "failed",
    }),
    /Project not found\./,
  );
  assert.equal(uploadAttempts, 0);
});

test("authorization runs before the first file is touched", async () => {
  const order: string[] = [];
  await runDocumentUploadBatch([fakeFile("a.jpg")], {
    authorize: async () => {
      order.push("authorize");
    },
    uploadOne: async () => {
      order.push("upload");
    },
    describeError: () => "failed",
  });
  assert.deepEqual(order, ["authorize", "upload"]);
});
