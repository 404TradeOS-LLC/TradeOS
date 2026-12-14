/**
 * Lazy PDFKit loading.
 *
 * pdfkit 0.21 pulls fontkit v3 (ESM-only), which breaks this CJS runtime
 * at require time (#1440 pinned 0.20.2). Loading pdfkit only when a PDF
 * is actually rendered keeps a broken pdfkit/fontkit upgrade from taking
 * down the whole API at cold start: non-PDF routes keep serving and only
 * PDF endpoints fail. The constructor is cached after first load.
 */
type PDFDocumentConstructor = typeof import("pdfkit");

let cached: Promise<PDFDocumentConstructor> | null = null;

export function loadPDFDocument(): Promise<PDFDocumentConstructor> {
  if (!cached) {
    cached = import("pdfkit").then(
      (mod) =>
        (mod as { default?: PDFDocumentConstructor }).default ??
        (mod as unknown as PDFDocumentConstructor),
    );
  }
  return cached;
}
