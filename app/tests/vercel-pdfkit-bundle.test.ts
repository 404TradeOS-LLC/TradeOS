import fs from "node:fs";
import path from "node:path";

describe("Vercel PDFKit bundle", () => {
  it("includes PDFKit standard-font modules in the Express function bundle", () => {
    const configPath = path.resolve(__dirname, "../vercel.json");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
      functions?: Record<string, { includeFiles?: string }>;
    };

    const includeFiles = config.functions?.["index.ts"]?.includeFiles ?? "";

    expect(includeFiles).toContain("vendor/knowledge-engine/**");
    expect(includeFiles).toContain("node_modules/pdfkit/js/standard-fonts/**");
    // Copperline document fonts (F9): the renderers read these from
    // modules/documents/fonts at runtime; without the glob the Vercel
    // bundle would silently fall back to Helvetica in production.
    expect(includeFiles).toContain("modules/documents/fonts/**");
    // Document frame CSS: renderDocumentFrameHtml reads frame.css at
    // runtime; without this glob the deployed function 500s ENOENT
    // (S069 evidence runs 50754517532/50759854258, staff + portal
    // closeout document). Note @vercel/node keys bundled files relative
    // to the repository root, so the file lands at
    // /var/task/app/modules/documents/frame.css — resolveFrameCssPath in
    // modules/documents/frame.ts resolves module-relative for exactly
    // that layout (run 50917554772 proved cwd-relative still ENOENTs
    // with this entry present).
    expect(includeFiles).toContain("modules/documents/frame.css");
  });
});

describe("PDFKit lazy loading (#1440 follow-up)", () => {
  const modulesDir = path.resolve(__dirname, "../modules");
  const rendererFiles = [
    "contracts/pdf.ts",
    "invoices/pdf.ts",
    "estimate-engine/materials-pdf.ts",
    "proposal-generator/service.ts",
  ];

  it("renderers do not statically import pdfkit (cold-start isolation)", () => {
    for (const rel of rendererFiles) {
      const src = fs.readFileSync(path.join(modulesDir, rel), "utf8");
      expect(src).not.toMatch(/^import .* from "pdfkit";/m);
      expect(src).toContain("loadPDFDocument()");
    }
  });

  it("loader dynamic-imports pdfkit and dependabot ignores >0.20.2", () => {
    const loader = fs.readFileSync(
      path.join(modulesDir, "documents/pdfkit-loader.ts"),
      "utf8",
    );
    expect(loader).toContain('import("pdfkit")');
    const dependabot = fs.readFileSync(
      path.resolve(__dirname, "../../.github/dependabot.yml"),
      "utf8",
    );
    expect(dependabot).toContain('dependency-name: "pdfkit"');
    expect(dependabot).toContain('">0.20.2"');
  });
});
