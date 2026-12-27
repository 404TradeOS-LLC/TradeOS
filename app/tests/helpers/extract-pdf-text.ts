import { inflateSync } from "node:zlib";

// Reads text from the compressed PDFKit streams used by our fixtures.
//
// Custom (embedded) fonts store text as 2-byte glyph codes with a
// ToUnicode CMap per font; standard fonts store 1-byte WinAnsi codes.
// This helper decodes both: it parses each font's ToUnicode CMap and
// resolves glyph codes through the font active at each text run (tracked
// via the /F<n> Tf operators in the content streams). Without the CMap
// step, text set in Space Grotesk / Inter decodes as glyph IDs, not
// characters, and every text assertion on the customer PDFs goes blind.
//
// A font with no ToUnicode object (PDFKit's built-in Helvetica) keeps the
// historical latin1 byte decoding.

type Cmap = Map<number, string>;

interface PdfFontMaps {
  /** Resource name ("F2") -> glyph-code map for that font. */
  byResource: Map<string, Cmap>;
}

function parseHexCodePoint(hex: string): string {
  // A ToUnicode value is one UTF-16 code unit per 4 hex digits; a
  // surrogate pair is two units.
  let out = "";
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    out += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
  }
  return out;
}

function parseCmapStream(decoded: string): Cmap {
  const map: Cmap = new Map();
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

function inflateStream(raw: Buffer): string | null {
  try {
    return inflateSync(raw).toString("latin1");
  } catch {
    return null;
  }
}

function collectObjects(pdf: Buffer): Map<number, string> {
  const latin = pdf.toString("latin1");
  const objects = new Map<number, string>();
  for (const match of latin.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)) {
    objects.set(Number(match[1]), match[2]);
  }
  return objects;
}

function extractStreamBody(objectBody: string): Buffer | null {
  // The regex's \r?\n before endstream already excludes the newline that
  // precedes it, so the capture group is the exact stream data — unlike
  // the index-based slicing in the original helper, nothing is trimmed.
  const match = objectBody.match(/stream\r?\n([\s\S]*?)\r?\nendstream/);
  return match ? Buffer.from(match[1], "latin1") : null;
}

function buildFontMaps(pdf: Buffer): PdfFontMaps {
  const objects = collectObjects(pdf);
  const fontToCmapObj = new Map<number, number>();
  for (const [num, body] of objects) {
    if (!body.includes("/Type /Font") || !body.includes("/Subtype /Type0")) continue;
    const toUnicode = body.match(/\/ToUnicode (\d+) 0 R/);
    if (toUnicode) fontToCmapObj.set(num, Number(toUnicode[1]));
  }
  const resourceToFont = new Map<string, number>();
  for (const body of objects.values()) {
    const fontDict = body.match(/\/Font <<([^>]*)>>/);
    if (!fontDict) continue;
    for (const entry of fontDict[1].matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      if (!resourceToFont.has(entry[1])) resourceToFont.set(entry[1], Number(entry[2]));
    }
  }
  const byResource = new Map<string, Cmap>();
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

function decodeHexToken(hex: string, cmap: Cmap | undefined): string {
  if (cmap && hex.length % 2 === 0) {
    const codes: number[] = [];
    let allMapped = hex.length > 0;
    for (let i = 0; i < hex.length; i += 4) {
      const code = Number.parseInt(hex.slice(i, i + 4), 16);
      if (!cmap.has(code)) {
        allMapped = false;
        break;
      }
      codes.push(code);
    }
    if (allMapped) return codes.map((code) => cmap.get(code)!).join("");
  }
  // Standard-font path (or an unmapped glyph code): historical latin1
  // byte decoding. Odd-length hex is padded the way PDF readers do.
  const padded = hex.padEnd(Math.ceil(hex.length / 2) * 2, "0");
  return Buffer.from(padded, "hex").toString("latin1");
}

/** Decode one inflated content stream, resolving glyph codes through the
 *  font active at each text run. Returns the decoded TJ text in order. */
function decodeContentStream(decoded: string, fontMaps: PdfFontMaps): string[] {
  const parts: string[] = [];
  let currentFont: string | null = null;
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

function contentStreams(pdf: Buffer): string[] {
  const streams: string[] = [];
  const latin = pdf.toString("latin1");
  // Frame each stream by its declared /Length: compressed bytes can
  // contain the literal sequences "stream\n" / "\nendstream", and a
  // delimiter scan then truncates one stream and skips the next whole
  // page (observed Dec 26: a 2-page invoice whose page-2 stamp the
  // helper could not see, though pdftotext read it fine).
  let framed = false;
  for (const match of latin.matchAll(/\/Length (\d+)[^>]*>>\r?\nstream\r?\n/g)) {
    framed = true;
    const start = match.index + match[0].length;
    const raw = pdf.subarray(start, start + Number(match[1]));
    const decoded = inflateStream(raw);
    if (decoded !== null) streams.push(decoded);
  }
  if (framed) return streams;
  for (const match of latin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const raw = Buffer.from(match[1], "latin1");
    const decoded = inflateStream(raw);
    if (decoded !== null) streams.push(decoded);
  }
  return streams;
}

export function extractPdfText(pdf: Buffer): string {
  return extractPdfTextStreams(pdf).join("\n");
}

export function extractPdfTextStreams(pdf: Buffer): string[] {
  const fontMaps = buildFontMaps(pdf);
  return contentStreams(pdf).map((decoded) => [decoded, ...decodeContentStream(decoded, fontMaps)].join("\n"));
}

export interface PdfTextRun {
  text: string;
  x: number;
  y: number;
}

/**
 * Text runs with their page coordinates, for layout assertions (the same
 * shape the proposal layout test used to parse inline). One entry per BT
 * block, text CMap-decoded the same way `extractPdfText` decodes it.
 */
export function extractPdfTextRuns(pdf: Buffer): PdfTextRun[] {
  const fontMaps = buildFontMaps(pdf);
  const result: PdfTextRun[] = [];
  for (const decoded of contentStreams(pdf)) {
    let currentFont: string | null = null;
    for (const block of decoded.matchAll(/BT\n([\s\S]*?)ET/g)) {
      const body = block[1];
      const position = body.match(/1 0 0 1 ([\d.-]+) ([\d.-]+) Tm/);
      if (!position) continue;
      // The font operator precedes the text inside the block; track it
      // across blocks so a font set in an earlier block still applies.
      const parts: string[] = [];
      const tokenPattern = /\/(F\d+) [\d.]+ Tf|\[([^\]]*)\]\s*TJ/g;
      for (const token of body.matchAll(tokenPattern)) {
        if (token[1]) {
          currentFont = token[1];
          continue;
        }
        if (token[2] === undefined) continue;
        const cmap = currentFont ? fontMaps.byResource.get(currentFont) : undefined;
        parts.push(
          Array.from(token[2].matchAll(/<([0-9a-f]+)>/gi), (hex) => decodeHexToken(hex[1], cmap)).join(""),
        );
      }
      result.push({ text: parts.join(""), x: Number(position[1]), y: Number(position[2]) });
    }
  }
  return result;
}
