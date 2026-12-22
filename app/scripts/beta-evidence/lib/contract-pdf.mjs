import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { assertApprovedRcUrl } from "./rc-target.mjs";

// S055 contract PDF evidence: download through the shipped staff
// (/api/documents/contracts/:id/pdf) or portal
// (/api/customer-portal/contracts/:id/pdf) route and extract rendered
// text so the scenario can assert project/scope/amount/signer/status
// truth and the ADR-007 no-overclaim boundary on the actual document,
// not only transport. Text extraction is a plain-JS port of
// app/tests/helpers/extract-pdf-text.ts (ToUnicode CMap decoding for the
// embedded Copperline fonts; latin1 fallback for standard fonts).

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function verifyContractPdfDownload({ request, baseUrl, contractId, portal = false }) {
  const origin = assertApprovedRcUrl(baseUrl);
  if (!UUID.test(contractId ?? "")) {
    throw new Error("A saved Contract UUID is required for PDF evidence.");
  }
  const route = portal
    ? `/api/customer-portal/contracts/${contractId}/pdf`
    : `/api/documents/contracts/${contractId}/pdf`;
  const response = await request.get(new URL(route, origin).href, {
    maxRedirects: 0, timeout: 60_000,
  });
  if (response.status() !== 200 || !/^application\/pdf(?:;|$)/i.test(response.headers()["content-type"] ?? "")) {
    throw new Error(`Contract PDF download failed (HTTP ${response.status()}); expected application/pdf.`);
  }
  const buffer = await response.body();
  if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-" || !buffer.subarray(-1024).includes("%%EOF")) {
    throw new Error("Contract PDF is missing its signature or end marker.");
  }
  return {
    buffer,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    text: extractPdfText(buffer),
  };
}

function parseHexCodePoint(hex) {
  // A ToUnicode value is one UTF-16 code unit per 4 hex digits; a
  // surrogate pair is two units.
  let out = "";
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    out += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
  }
  return out;
}

function parseCmapStream(decoded) {
  const map = new Map();
  for (const block of decoded.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const entry of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) {
      map.set(Number.parseInt(entry[1], 16), parseHexCodePoint(entry[2]));
    }
  }
  for (const block of decoded.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1];
    // Array form: <lo> <hi> [<u0> <u1> ...]
    for (const entry of body.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*\[([^\]]*)\]/gi)) {
      const lo = Number.parseInt(entry[1], 16);
      const unicodes = [...entry[3].matchAll(/<([0-9a-f]+)>/gi)].map((m) => parseHexCodePoint(m[1]));
      unicodes.forEach((text, offset) => map.set(lo + offset, text));
    }
    // Range form: <lo> <hi> <start> (explicit-array entries already consumed)
    const withoutArrays = body.replace(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*\[[^\]]*\]/gi, "");
    for (const entry of withoutArrays.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) {
      const lo = Number.parseInt(entry[1], 16);
      const hi = Number.parseInt(entry[2], 16);
      const start = Number.parseInt(entry[3], 16);
      for (let code = lo; code <= hi; code++) {
        map.set(code, String.fromCodePoint(start + (code - lo)));
      }
    }
  }
  return map;
}

function inflateStream(raw) {
  try {
    return inflateSync(raw).toString("latin1");
  } catch {
    return null;
  }
}

function collectObjects(pdf) {
  const latin = pdf.toString("latin1");
  const objects = new Map();
  for (const match of latin.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)) {
    objects.set(Number(match[1]), match[2]);
  }
  return objects;
}

function extractStreamBody(objectBody) {
  // The regex's \r?\n before endstream already excludes the newline that
  // precedes it, so the capture group is the exact stream data — unlike
  // the index-based slicing in the original helper, nothing is trimmed.
  const match = objectBody.match(/stream\r?\n([\s\S]*?)\r?\nendstream/);
  return match ? Buffer.from(match[1], "latin1") : null;
}

function buildFontMaps(pdf) {
  const objects = collectObjects(pdf);
  const fontToCmapObj = new Map();
  for (const [num, body] of objects) {
    if (!body.includes("/Type /Font") || !body.includes("/Subtype /Type0")) continue;
    const toUnicode = body.match(/\/ToUnicode (\d+) 0 R/);
    if (toUnicode) fontToCmapObj.set(num, Number(toUnicode[1]));
  }
  const resourceToFont = new Map();
  for (const body of objects.values()) {
    const fontDict = body.match(/\/Font <<([^>]*)>>/);
    if (!fontDict) continue;
    for (const entry of fontDict[1].matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      if (!resourceToFont.has(entry[1])) resourceToFont.set(entry[1], Number(entry[2]));
    }
  }
  const byResource = new Map();
  for (const [resource, fontObj] of resourceToFont) {
    const cmapObj = fontToCmapObj.get(fontObj);
    if (cmapObj === undefined) continue;
    const streamBody = extractStreamBody(objects.get(cmapObj) ?? "");
    if (!streamBody) continue;
    const decoded = inflateStream(streamBody);
    if (decoded) byResource.set(resource, parseCmapStream(decoded));
  }
  return { byResource };
}

function decodeHexToken(hex, cmap) {
  if (cmap && hex.length % 2 === 0) {
    const codes = [];
    let allMapped = hex.length > 0;
    for (let i = 0; i < hex.length; i += 4) {
      const code = Number.parseInt(hex.slice(i, i + 4), 16);
      if (!cmap.has(code)) {
        allMapped = false;
        break;
      }
      codes.push(code);
    }
    if (allMapped) return codes.map((code) => cmap.get(code)).join("");
  }
  // Standard-font path (or an unmapped glyph code): historical latin1
  // byte decoding. Odd-length hex is padded the way PDF readers do.
  const padded = hex.padEnd(Math.ceil(hex.length / 2) * 2, "0");
  return Buffer.from(padded, "hex").toString("latin1");
}

/** Decode one inflated content stream, resolving glyph codes through the
 *  font active at each text run. Returns the decoded TJ text in order. */
function decodeContentStream(decoded, fontMaps) {
  const parts = [];
  let currentFont = null;
  // Walk the stream in order so /F<n> Tf operators apply to the text
  // that follows them, not to text that precedes them.
  const tokenPattern = /\/(F\d+) [\d.]+ Tf|\[([^\]]*)\]\s*TJ/g;
  for (const token of decoded.matchAll(tokenPattern)) {
    if (token[1]) {
      currentFont = token[1];
      continue;
    }
    const arrayBody = token[2];
    if (arrayBody === undefined) continue;
    const cmap = currentFont ? fontMaps.byResource.get(currentFont) : undefined;
    parts.push(
      Array.from(arrayBody.matchAll(/<([0-9a-f]+)>/gi), (hex) => decodeHexToken(hex[1], cmap)).join(""),
    );
  }
  return parts;
}

function contentStreams(pdf) {
  const streams = [];
  const latin = pdf.toString("latin1");
  for (const match of latin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    // The regex's \r?\n before endstream already excludes the newline
    // that precedes it: the capture group is the exact stream data.
    // (Do not trim a trailing byte here — the historical index-based
    // slicing needed .subarray(0, -1) for its trailing newline; the
    // regex form does not.)
    const raw = Buffer.from(match[1], "latin1");
    const decoded = inflateStream(raw);
    if (decoded !== null) streams.push(decoded);
  }
  return streams;
}

/**
 * Layout-whitespace-normalized text for prose assertions: the contract
 * PDF renders scope/terms in a narrow column, so long prose wraps and
 * extraction joins runs with newlines — a single-line expected string can
 * never match verbatim. Collapse whitespace on both sides before
 * comparing; word content and order are still asserted exactly.
 */
export function normalizePdfProse(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

export function pdfProseIncludes(pdfText, expected) {
  return normalizePdfProse(pdfText).includes(normalizePdfProse(expected));
}

export function extractPdfText(pdf) {
  return extractPdfTextStreams(pdf).join("\n");
}

export function extractPdfTextStreams(pdf) {
  const fontMaps = buildFontMaps(pdf);
  return contentStreams(pdf).map((decoded) => [decoded, ...decodeContentStream(decoded, fontMaps)].join("\n"));
}

