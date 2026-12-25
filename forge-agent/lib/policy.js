export const REPO = "404TradeOS-LLC/TradeOS";
export const READY_LABEL = "forge:ready";
const FULL_SHA = /^[a-f0-9]{40}$/;

// Gate 6 (#910): draft content must never carry secret-shaped strings into
// a PR. Patterns match credential shapes, not mere mentions: naming an env
// var or writing "token = <value>" / "token = REDACTED" stays allowed.
const SECRET_SHAPES = [
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{8,}@/i,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b\s*[:=]\s*["']?(?![<\[{(]|redacted|example|placeholder|changeme|your[-_ ]|xxx|\*\*\*)[^\s"']{12,}/i,
];

export function scanForSecrets(content) {
  return SECRET_SHAPES.some((shape) => shape.test(content));
}

export function validateDraft({ issueNumber, baseSha, files } = {}) {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw Error("Invalid issue number");
  if (typeof baseSha !== "string" || !FULL_SHA.test(baseSha)) throw Error("Exact 40-digit main SHA required");
  if (!Array.isArray(files) || files.length < 1 || files.length > 4) throw Error("Invalid bounded file count");
  const seen = new Set();
  let total = 0;
  const bounded = files.map((f) => {
    if (typeof f?.path !== "string" || typeof f?.content !== "string") throw Error("Invalid file input");
    const parts = f.path.split("/");
    if (parts[0] !== "docs" || parts[1] !== "forge" || !f.path.endsWith(".md") ||
      parts.length < 3 || parts.some((p) => !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(p) || p === "..") ||
      f.path.includes("..") || f.path.includes("\\") || f.path.includes("%")) {
      throw Error("Pilot is limited to docs/forge Markdown");
    }
    if (!f.content.trim() || seen.has(f.path)) throw Error("Empty or duplicate file");
    if (scanForSecrets(f.content)) throw Error("Draft content contains a secret-shaped string; refused");
    seen.add(f.path);
    total += Buffer.byteLength(f.content, "utf8");
    return { path: f.path, content: f.content };
  });
  if (total > 48 * 1024) throw Error("Pilot files exceed 48 KiB");
  return {
    issueNumber, baseSha, files: bounded,
    branch: "forge/issue-" + issueNumber + "-" + baseSha.slice(0, 12),
  };
}
