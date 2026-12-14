// Jest transformer for the ESM-only packages pdfkit 0.21 pulls in
// (fontkit v3 and its unicode-* dependencies). Jest's CommonJS runtime
// cannot load them, and ts-jest does not transform plain JS in
// node_modules, so transpile just those files with the TypeScript
// compiler already in devDependencies. Wired up via
// transformIgnorePatterns in jest.config.js / jest.integration.config.js.
const ts = require("typescript");

module.exports = {
  process(sourceText, sourcePath) {
    // import.meta has no CommonJS equivalent; the only use in these
    // packages is locating a sibling data file, which __filename serves.
    const source = sourceText.replaceAll(
      "import.meta.url",
      'require("node:url").pathToFileURL(__filename).href',
    );
    const { outputText } = ts.transpileModule(source, {
      fileName: sourcePath,
      compilerOptions: {
        allowJs: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    return { code: outputText };
  },
};
