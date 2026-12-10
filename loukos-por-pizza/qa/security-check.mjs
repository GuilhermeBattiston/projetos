import { readdir, readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Focused source/build guard; complements, never replaces, Gitleaks/CodeQL or an audit.
const root = fileURLToPath(new URL("../", import.meta.url));
const excluded = new Set([
  "node_modules",
  ".git",
  "data",
  "storage",
  "coverage",
  "artifacts",
]);
const rules = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /\b(?:APP_USR|TEST)-\d{7,}-[a-zA-Z0-9-]{20,}\b/g,
  /\bsk_live_[a-zA-Z0-9]{16,}\b/g,
  /\bgh[pousr]_[a-zA-Z0-9]{30,}\b/g,
];
const findings = [];
async function walk(dir, built = false) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (excluded.has(entry.name) || entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name),
      rel = path.relative(root, full);
    if (entry.isDirectory()) {
      await walk(full, built || entry.name === "dist");
      continue;
    }
    if (
      built &&
      (/\.env(?:\.|$)|\.(?:sqlite|sqlite3|db|sql|pem|key)(?:$|-)/i.test(
        entry.name,
      ) ||
        rel.includes("server" + path.sep))
    )
      findings.push({ file: rel, rule: "private-file-in-build" });
    if (
      !/\.(?:[cm]?js|jsx|ts|tsx|json|ya?ml|html|env|example|md|txt)$/.test(
        entry.name,
      )
    )
      continue;
    if ((await stat(full)).size > 3_000_000) continue;
    const source = await readFile(full, "utf8");
    for (let i = 0; i < rules.length; i++) {
      rules[i].lastIndex = 0;
      if (rules[i].test(source))
        findings.push({ file: rel, rule: "credential-pattern-" + i });
    }
  }
}
await walk(root);
if (findings.length) {
  console.error(JSON.stringify({ result: "FAIL", findings }, null, 2));
  process.exitCode = 1;
} else
  console.log(
    "PASS: focused credential scan and private-file/build boundary. No secret values printed.",
  );
