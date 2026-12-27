import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "project-document-delete.tsx"), "utf8");
const workspaceSource = fs.readFileSync(path.join(here, "project-workspace.tsx"), "utf8");

test("document delete asks for confirmation naming the file before deleting", () => {
  assert.match(source, /window\.confirm\(/);
  assert.match(source, /Delete "\$\{fileName\}"/);
  assert.match(source, /cannot be undone/);
  const confirmIndex = source.indexOf("window.confirm(");
  const actionIndex = source.indexOf("deleteProjectFileAction(formData)");
  assert.notEqual(actionIndex, -1, "expected the shared delete action to be called");
  assert.ok(confirmIndex < actionIndex, "confirmation must precede the delete call");
});

test("document delete reuses the shared action without submitting a storage path", () => {
  assert.match(source, /import \{ deleteProjectFileAction \} from "@\/app\/actions\/projects";/);
  assert.match(source, /formData\.set\("projectId", projectId\)/);
  assert.match(source, /formData\.set\("fileId", fileId\)/);
  assert.match(source, /formData\.set\("returnTo", "documents"\)/);
  assert.doesNotMatch(source, /storagePath/, "storage path is resolved server-side, never submitted");
});

test("document delete shows pending and inline error states", () => {
  assert.match(source, /disabled=\{isPending\}/);
  assert.match(source, /Deleting…/);
  assert.match(source, /role="alert"/);
  assert.match(source, /Couldn't delete this document/);
});

test("document delete lets the action redirect navigate instead of reporting it as failure", () => {
  assert.match(source, /NEXT_REDIRECT/);
  assert.match(source, /throw err;/);
  assert.match(source, /router\.refresh\(\)/);
});

test("photos & documents tab exposes delete for uploaded files only to crm.write roles", () => {
  const documentsCase = workspaceSource.slice(
    workspaceSource.indexOf('case "photos-documents":'),
    workspaceSource.indexOf('case "tasks":'),
  );
  assert.match(documentsCase, /hasPermission\(currentRole, "crm\.write"\)/);
  assert.match(
    documentsCase,
    /<ProjectDocumentDelete projectId=\{project\.id\} fileId=\{file\.id\} fileName=\{file\.fileName\} \/>/,
  );
  // Generated lifecycle documents (proposals/contracts/invoices) are not
  // deletable files: the control is attached once, to uploaded files only.
  assert.equal(workspaceSource.match(/<ProjectDocumentDelete/g)?.length, 1);
});

test("cleanup warning is carried in the URL so it survives row removal", () => {
  // Row-scoped state unmounts with the deleted row; the page banner keyed
  // off cleanupFailed=1 is the persistent owner of the warning.
  assert.match(source, /router\.push\(`\/projects\/\$\{projectId\}\?tab=documents&cleanupFailed=1`\)/);
  assert.doesNotMatch(source, /storage cleanup didn't finish/);
});

test("photo delete form wrapper is a Server Action", () => {
  const panel = fs.readFileSync(path.join(here, "project-photo-panel.tsx"), "utf8");
  assert.match(panel, /action=\{async \(formData\) => \{\s*"use server";/);
});
