// CJS stand-in for unicode-properties' "#binary-trie" subpath import,
// which Jest resolves to an ESM file it will not transform. Mirrors
// node_modules/unicode-properties/binaryTrie.node.js.
const fs = require("node:fs");
const path = require("node:path");

function getBinaryTrie() {
  return fs.readFileSync(
    path.join(__dirname, "..", "..", "node_modules", "unicode-properties", "data.trie"),
  );
}

module.exports = { getBinaryTrie };
