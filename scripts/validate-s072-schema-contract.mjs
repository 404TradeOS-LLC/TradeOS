#!/usr/bin/env node
// S072 — frontend-critical schema contract validator.
//
// Parses the derivation table in
// docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md and the
// FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS array in app/backend/health.ts
// and fails when they differ, so the recorded derivation and the code
// /ready actually probes cannot drift apart. An addition or removal must
// be recorded in the derivation table with its justifying read first;
// only then does this check pass.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOC_RELATIVE = path.join("docs", "architecture", "S072_FRONTEND_CRITICAL_CONTRACT.md");
const CODE_RELATIVE = path.join("app", "backend", "health.ts");

export function readContractPairsFromDoc(rootDir = root) {
  const doc = fs.readFileSync(path.join(rootDir, DOC_RELATIVE), "utf8");
  const pairs = [];
  for (const line of doc.split("\n")) {
    const match = /^\| `([a-z0-9_]+)\.([a-z0-9_]+)` \|/.exec(line);
    if (match) pairs.push(`${match[1]}.${match[2]}`);
  }
  return pairs;
}

export function readContractPairsFromCode(rootDir = root) {
  const code = fs.readFileSync(path.join(rootDir, CODE_RELATIVE), "utf8");
  const block = /FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS = \[([\s\S]*?)\] as const/.exec(code);
  if (!block) throw new Error("FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS array not found in app/backend/health.ts");
  return [...block[1].matchAll(/\["([^"]+)",\s*"([^"]+)"\]/g)].map((match) => `${match[1]}.${match[2]}`);
}

export function validateSchemaContract({ rootDir = root, docPairs = readContractPairsFromDoc(rootDir), codePairs = readContractPairsFromCode(rootDir) } = {}) {
  const errors = [];
  if (docPairs.length === 0) errors.push("derivation record has no contract pairs");
  if (codePairs.length === 0) errors.push("health.ts has no contract pairs");
  const missing = docPairs.filter((pair) => !codePairs.includes(pair));
  const extra = codePairs.filter((pair) => !docPairs.includes(pair));
  for (const pair of missing) errors.push(`derivation record lists ${pair} but health.ts does not probe it`);
  for (const pair of extra) errors.push(`health.ts probes ${pair} but the derivation record does not justify it`);
  const docDupes = docPairs.filter((pair, index) => docPairs.indexOf(pair) !== index);
  const codeDupes = codePairs.filter((pair, index) => codePairs.indexOf(pair) !== index);
  for (const pair of [...new Set(docDupes)]) errors.push(`derivation record lists ${pair} more than once`);
  for (const pair of [...new Set(codeDupes)]) errors.push(`health.ts probes ${pair} more than once`);
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const errors = validateSchemaContract();
    if (errors.length) {
      console.error(`S072 schema contract mismatch:\n- ${errors.join("\n- ")}`);
      process.exitCode = 1;
    } else {
      const pairs = readContractPairsFromCode();
      console.log(`S072 frontend-critical schema contract matches: ${pairs.length} pairs in the derivation record and health.ts.`);
    }
  } catch (error) {
    console.error(`S072 schema contract validation failed: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  }
}
