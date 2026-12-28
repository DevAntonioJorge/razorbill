#!/usr/bin/env node
// osv-gate.mjs — run osv-scanner (or read a saved JSON report) and fail only on high/critical findings.
// Exit codes: 0 below threshold, 1 blocking findings (>= HIGH / CVSS >= 7.0), 2 scanner or report error.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const fileArg = process.argv[2];

let rawJson = "";
if (fileArg) {
  try {
    rawJson = readFileSync(fileArg, "utf8");
  } catch {
    console.error(`osv-gate: could not read report "${fileArg}"`);
    process.exit(2);
  }
} else {
  const result = spawnSync("osv-scanner", ["scan", "source", "-r", ".", "--format", "json"], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.error) {
    console.error(`osv-gate: failed to run osv-scanner: ${result.error.message}`);
    process.exit(2);
  }
  // osv-scanner exits 0 (clean) or 1 (vulnerabilities found); anything else is an error.
  if (result.status !== 0 && result.status !== 1) {
    console.error(`osv-gate: osv-scanner exited with status ${result.status}`);
    if (result.stderr) console.error(result.stderr.trim());
    process.exit(2);
  }
  rawJson = result.stdout;
}

let report;
try {
  report = JSON.parse(rawJson);
} catch {
  console.error("osv-gate: unreadable JSON report from osv-scanner");
  process.exit(2);
}

if (!Array.isArray(report?.results)) {
  console.error("osv-gate: incomplete report (missing results array)");
  process.exit(2);
}

const isBlocking = (vuln, groupMaxSeverity) => {
  const score = Number(groupMaxSeverity);
  if (Number.isFinite(score) && score >= 7.0) return true;
  const dbSeverity = String(vuln?.database_specific?.severity ?? "").toUpperCase();
  if (dbSeverity === "HIGH" || dbSeverity === "CRITICAL") return true;
  return false;
};

const blocking = [];
let total = 0;

for (const res of report.results) {
  for (const pkg of res?.packages ?? []) {
    const pkgName = pkg?.package?.name ?? "unknown";
    const groups = pkg?.groups ?? [];
    for (const vuln of pkg?.vulnerabilities ?? []) {
      total += 1;
      const group = groups.find((g) => Array.isArray(g?.ids) && g.ids.includes(vuln.id));
      if (isBlocking(vuln, group?.max_severity)) {
        blocking.push(
          `${pkgName} ${vuln.id} (severity: ${group?.max_severity ?? vuln?.database_specific?.severity ?? "high+"})`,
        );
      }
    }
  }
}

console.log(`osv-gate: ${total} findings, ${blocking.length} blocking (high/critical)`);
if (blocking.length > 0) {
  for (const item of blocking) {
    console.error(`  ${item}`);
  }
  process.exit(1);
}
