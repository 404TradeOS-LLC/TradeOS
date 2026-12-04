import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// No jest/vitest/RTL harness exists for `web/`'s App Router pages (see
// page-header-consistency.test.ts for the established precedent), so these pin
// the *shape* of the project-edit wiring rather than rendering it. A staging
// acceptance test (2026-10-31) proved the project overview exposed no way to
// edit a project: the existing EditProjectForm was imported nowhere, so the
// update path (PATCH /api/v1/projects/:id via updateProjectAction) was
// unreachable from the UI. These tests fail if a future edit orphans the form
// again or drops the edit affordance from either project view.

const HERE = path.dirname(fileURLToPath(import.meta.url));

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(HERE, relativePath), "utf8");
}

test("project edit page renders the existing EditProjectForm behind the shared PageHeader", () => {
  const source = readSource("edit/page.tsx");
  assert.match(source, /import\s*\{\s*EditProjectForm\s*\}\s*from\s*["']\.\.\/edit-form["']/, "must import EditProjectForm");
  assert.match(
    source,
    /<EditProjectForm\s+project=\{project\}\s+customers=\{customers\}\s*\/>/,
    "must render EditProjectForm for the loaded project with the org customer list"
  );
  assert.match(
    source,
    /import\s*\{\s*getProject,\s*listCustomers\s*\}\s*from\s*["']@\/lib\/api["']/,
    "must load the org customer list for the picker"
  );
  assert.match(source, /listCustomers\(token/, "must load customers with the session token");
  assert.match(
    source,
    /import\s*\{\s*PageHeader\s*\}\s*from\s*["']@\/components\/shared\/page-header["']/,
    "must use the shared PageHeader"
  );
  assert.match(source, /breadcrumbs=\{\[/, "PageHeader must carry breadcrumbs back to the project");
  assert.match(source, /href:\s*`\/projects\/\$\{project\.id\}`/, "breadcrumbs must link back to the project page");
});

test("lead overview exposes an Edit project link gated on canEditProject", () => {
  const source = readSource("../../../../components/projects/lead-overview.tsx");
  assert.match(source, /canEditProject:\s*boolean/, "LeadOverview must accept a canEditProject prop");
  assert.match(source, /\{canEditProject\s*\?/, "the edit link must be gated on canEditProject");
  assert.match(source, /href=\{`\/projects\/\$\{project\.id\}\/edit`\}/, "must link to the project edit page");
  assert.match(source, /Edit project/, "must label the link Edit project");
});

test("project detail page wires canEditProject into both views", () => {
  const source = readSource("page.tsx");
  assert.match(source, /canEditProject=\{canEditProject\}/, "must pass canEditProject to LeadOverview");
  assert.match(
    source,
    /href:\s*`\/projects\/\$\{project\.id\}\/edit`,\s*label:\s*"Edit project"/,
    "must add an Edit project action to the workspace header"
  );
});

test("EditProjectForm covers the core editable project fields", () => {
  const source = readSource("edit-form.tsx");
  for (const field of ["projectId", "name", "customerId", "jobType", "siteAddress", "simpleScope"]) {
    assert.match(source, new RegExp(`name="${field}"`), `EditProjectForm must submit a ${field} field`);
  }
  assert.match(source, /updateProjectAction/, "EditProjectForm must submit through updateProjectAction");
});

test("EditProjectForm offers a customer picker that can link and unlink", () => {
  const source = readSource("edit-form.tsx");
  assert.match(
    source,
    /import\s*\{\s*SelectField\s*\}\s*from\s*["']@\/components\/ui\/select-field["']/,
    "must use the canonical SelectField for the customer picker"
  );
  assert.match(source, /<SelectField/, "must render a SelectField for the customer");
  assert.match(
    source,
    /const initialCustomerId = project\.customerId \?\? ""/,
    "picker state must start from the linked customer"
  );
  assert.match(source, /value=\{customerId\}/, "picker must be controlled by the selection state");
  assert.match(source, /<option value="">No customer linked<\/option>/, "picker must offer an explicit unlink option");
  assert.match(
    source,
    /customers\.map\(\(customer\)/,
    "picker must list the org customers passed by the edit page"
  );
  assert.match(source, /value=\{customer\.id\}/, "each option must submit the customer id");
});

test("EditProjectForm only submits customerId when the selection changes", () => {
  const source = readSource("edit-form.tsx");
  // A linked customer missing from the list (e.g. soft-deleted) must never be
  // silently unlinked by an unrelated edit: the field is omitted unless the
  // user changes the selection.
  assert.match(
    source,
    /\{customerId !== initialCustomerId && <input type="hidden" name="customerId" value=\{customerId\} \/>\}/,
    "customerId must be submitted only when the selection differs from the loaded link"
  );
  assert.match(
    source,
    /linkedCustomerMissing/,
    "must detect a linked customer absent from the picker options"
  );
  assert.match(
    source,
    /<option value=\{project\.customerId \?\? ""\} disabled>/,
    "a missing linked customer must stay visible as a disabled option, never as a silently dropped link"
  );
});

test("updateProjectAction sends the picked customer (or an explicit unlink) to the project PATCH", () => {
  const source = readSource("../../../../app/actions/projects.ts");
  assert.match(source, /formData\.has\("customerId"\)/, "must send customerId only when the picker changed");
  assert.match(source, /customerId: customerId \|\| null/, "an explicit empty pick must send null (unlink), not omit the field");
});
