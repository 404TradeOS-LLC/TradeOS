import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { extractPdfText, pdfProseIncludes, verifyContractPdfDownload } from "./contract-pdf.mjs";

const contractId = "1643d999-509c-4742-8d68-46c6a9129d55";
const baseUrl = "https://tradeos-costbook-web-fixture.vercel.app";

// Minimal PDFKit-shaped fixture: one flate content stream whose TJ array
// carries hex-encoded standard-font text (the latin1 decode path; the
// embedded-font ToUnicode path is covered by app/tests/documents.pdf).
function syntheticPdf(text) {
  const hex = Buffer.from(text, "latin1").toString("hex");
  const stream = deflateSync(Buffer.from(`BT /F1 12 Tf [<${hex}>] TJ ET`, "latin1"));
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length 999 >>\nstream\n", "latin1"),
    stream,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]);
}

test("extracts rendered text from a compressed content stream", () => {
  const text = extractPdfText(syntheticPdf("Signed by: S055 Customer $7,105.07"));
  assert.ok(text.includes("Signed by: S055 Customer $7,105.07"));
});

test("staff download verifies transport and returns extracted text", async () => {
  const pdf = syntheticPdf("Contract Signed");
  const calls = [];
  const request = {
    get: async (url, options) => {
      calls.push([url, options]);
      return {
        status: () => 200,
        headers: () => ({ "content-type": "application/pdf" }),
        body: async () => pdf,
      };
    },
  };
  const result = await verifyContractPdfDownload({ request, baseUrl, contractId });
  assert.deepEqual(calls, [
    [`${baseUrl}/api/documents/contracts/${contractId}/pdf`, { maxRedirects: 0, timeout: 60_000 }],
  ]);
  assert.equal(result.bytes, pdf.length);
  assert.ok(result.text.includes("Contract Signed"));
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test("portal download uses the customer-portal route", async () => {
  const pdf = syntheticPdf("Contract Voided");
  let observed = null;
  const request = {
    get: async (url) => {
      observed = url;
      return {
        status: () => 200,
        headers: () => ({ "content-type": "application/pdf; charset=binary" }),
        body: async () => pdf,
      };
    },
  };
  const result = await verifyContractPdfDownload({ request, baseUrl, contractId, portal: true });
  assert.equal(observed, `${baseUrl}/api/customer-portal/contracts/${contractId}/pdf`);
  assert.ok(result.text.includes("Contract Voided"));
});

for (const [name, response] of [
  ["denied download", { status: () => 404, headers: () => ({}), body: async () => Buffer.alloc(0) }],
  ["non-PDF content type", { status: () => 200, headers: () => ({ "content-type": "text/html" }), body: async () => syntheticPdf("x") }],
  ["missing PDF markers", { status: () => 200, headers: () => ({ "content-type": "application/pdf" }), body: async () => Buffer.from("not a pdf") }],
]) {
  test(`refuses PDF evidence: ${name}`, async () => {
    await assert.rejects(
      verifyContractPdfDownload({ request: { get: async () => response }, baseUrl, contractId }),
    );
  });
}

test("requires a contract UUID before any request", async () => {
  let called = false;
  await assert.rejects(
    verifyContractPdfDownload({
      request: { get: async () => { called = true; } },
      baseUrl,
      contractId: "not-a-uuid",
    }),
  );
  assert.equal(called, false);
});

test("prose assertions survive PDF line wrapping of long scope text", () => {
  const scope = "S055 certification scope abc123: remove glued-down linoleum and install the flooring material allowance.";
  const wrapped = "S055 certification scope abc123: remove glued-down\nlinoleum and install the flooring material\nallowance.";
  assert.equal(wrapped.includes(scope), false);
  assert.equal(pdfProseIncludes(wrapped, scope), true);
  assert.equal(pdfProseIncludes(wrapped, "install the flooring material allowance."), true);
  assert.equal(pdfProseIncludes(wrapped, "install the carpet allowance."), false);
});
