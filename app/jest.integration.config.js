/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.integration.ts"],
  // pdfkit 0.21 depends on fontkit v3 (ESM only, with ESM unicode-*
  // dependencies), which Jest's CommonJS runtime cannot load. Transpile
  // just those packages to CommonJS; everything else in node_modules
  // stays untransformed. See tests/transformers/esm-to-cjs.js.
  transform: {
    "^.+\\.tsx?$": ["ts-jest", {}],
    "^.+\\.m?js$": "<rootDir>/tests/transformers/esm-to-cjs.js",
  },
  moduleNameMapper: {
    "^#binary-trie$": "<rootDir>/tests/shims/binary-trie.js",
  },
  transformIgnorePatterns: [
    "/node_modules/(?!(fontkit|unicode-properties|unicode-trie|dfa|restructure|brotli|linebreak|png-js|@noble/ciphers)/)",
  ],
};
