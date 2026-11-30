import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readContractPairsFromCode, readContractPairsFromDoc, validateSchemaContract } from "../validate-s072-schema-contract.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("S072 schema contract record matches the pairs health.ts probes", () => {
  assert.deepEqual(validateSchemaContract({ rootDir: root }), []);
  const docPairs = readContractPairsFromDoc(root);
  const codePairs = readContractPairsFromCode(root);
  assert.equal(docPairs.length, 34);
  assert.equal(codePairs.length, 34);
  assert.deepEqual([...docPairs].sort(), [...codePairs].sort());
});

test("S072 schema contract rejects a pair the record justifies but the code does not probe", () => {
  const docPairs = readContractPairsFromDoc(root);
  const codePairs = readContractPairsFromCode(root).filter((pair) => pair !== "proposals.final_price");
  const errors = validateSchemaContract({ docPairs, codePairs });
  assert.ok(errors.some((error) => error.includes("derivation record lists proposals.final_price but health.ts does not probe it")));
});

test("S072 schema contract rejects a pair the code probes but the record does not justify", () => {
  const docPairs = readContractPairsFromDoc(root).filter((pair) => pair !== "contracts.signature_ip_reported");
  const codePairs = readContractPairsFromCode(root);
  const errors = validateSchemaContract({ docPairs, codePairs });
  assert.ok(errors.some((error) => error.includes("health.ts probes contracts.signature_ip_reported but the derivation record does not justify it")));
});

test("S072 schema contract rejects duplicates and empty sides", () => {
  const docPairs = readContractPairsFromDoc(root);
  const codePairs = readContractPairsFromCode(root);
  assert.ok(validateSchemaContract({ docPairs: [...docPairs, docPairs[0]], codePairs }).some((error) =>
    error.includes("more than once")));
  assert.ok(validateSchemaContract({ docPairs: [], codePairs }).some((error) =>
    error.includes("derivation record has no contract pairs")));
  assert.ok(validateSchemaContract({ docPairs, codePairs: [] }).some((error) =>
    error.includes("health.ts has no contract pairs")));
});
