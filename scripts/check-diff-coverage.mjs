#!/usr/bin/env node
// check-diff-coverage.mjs — intersects coverage/lcov.info with changed lines in git.
// Exit codes: 0 >= min (or no instrumented changed lines), 1 below min, 2 unusable input.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const argValue = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const base = argValue("--base", "origin/main");
const lcovPath = argValue("--lcov", "coverage/lcov.info");
const min = Number(argValue("--min", "80"));

if (!Number.isFinite(min) || min < 0 || min > 100) {
  console.error(`diff-coverage: invalid --min value "${min}"`);
  process.exit(2);
}

const git = (args, { diffExit = false } = {}) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (
      diffExit &&
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      error.status === 1 &&
      "stdout" in error &&
      typeof error.stdout === "string"
    ) {
      return error.stdout;
    }
    return null;
  }
};

const bail = (msg) => {
  console.error(`diff-coverage: ${msg}`);
  process.exit(2);
};

if (!existsSync(lcovPath)) bail(`missing lcov report at ${lcovPath}`);
const top = git(["rev-parse", "--show-toplevel"])?.trim();
if (!top) bail("not inside a git work tree");
process.chdir(top);

const mergeBase = git(["merge-base", base, "HEAD"])?.trim();
if (!mergeBase) bail(`no merge base against ${base}`);

const coverageByFile = new Map();
let currentFile = null;
for (const rawLine of readFileSync(lcovPath, "utf8").split("\n")) {
  const line = rawLine.trim();
  if (line.startsWith("SF:")) {
    currentFile = line.slice(3).replaceAll("\\", "/");
    if (currentFile.startsWith(`${top}/`)) {
      currentFile = currentFile.slice(top.length + 1);
    }
    coverageByFile.set(currentFile, new Map());
  } else if (line.startsWith("DA:") && currentFile) {
    const [lineStr, hitStr] = line.slice(3).split(",");
    const lineNum = Number(lineStr);
    const hits = Number(hitStr);
    if (Number.isInteger(lineNum) && Number.isFinite(hits)) {
      coverageByFile.get(currentFile).set(lineNum, hits);
    }
  } else if (line === "end_of_record") {
    currentFile = null;
  }
}

const changedLinesByFile = new Map();
const recordLines = (diffText) => {
  let file = null;
  let newLine = 0;
  let inHeader = false;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("diff ")) {
      inHeader = true;
    } else if (inHeader && line.startsWith("+++ ")) {
      const target = line.slice(4);
      file = target === "/dev/null" ? null : target.replace(/^b\//, "");
    } else if (line.startsWith("@@ ")) {
      inHeader = false;
      const match = /\+(\d+)/.exec(line);
      newLine = match ? Number(match[1]) : 0;
    } else if (!inHeader && file) {
      if (line.startsWith("+")) {
        if (!changedLinesByFile.has(file)) changedLinesByFile.set(file, new Set());
        changedLinesByFile.get(file).add(newLine);
        newLine += 1;
      } else if (!line.startsWith("-")) {
        newLine += 1;
      }
    }
  }
};

const tracked = git(["diff", "--unified=0", mergeBase, "--"]);
if (tracked === null) bail(`could not diff against ${mergeBase}`);
recordLines(tracked);

const untracked = git(["ls-files", "--others", "--exclude-standard"]);
if (untracked === null) bail("could not list untracked files");
for (const file of untracked.split("\n").filter(Boolean)) {
  const diff = git(["diff", "--no-index", "--unified=0", "/dev/null", file], { diffExit: true });
  if (diff !== null) recordLines(diff);
}

let total = 0;
let covered = 0;
const missed = [];

for (const [file, lines] of changedLinesByFile.entries()) {
  const cov = coverageByFile.get(file);
  if (!cov) continue;
  for (const lineNum of lines) {
    if (!cov.has(lineNum)) continue;
    total += 1;
    if (cov.get(lineNum) > 0) {
      covered += 1;
    } else {
      missed.push(`${file}:${lineNum}`);
    }
  }
}

if (total === 0) {
  console.log("diff-coverage: no instrumented changed lines");
  process.exit(0);
}

const pct = (covered / total) * 100;
console.log(
  `diff-coverage: ${covered}/${total} changed lines covered (${pct.toFixed(1)}%, min ${min}%)`,
);
if (pct < min) {
  console.error(`diff-coverage: missed lines (up to 20): ${missed.slice(0, 20).join(", ")}`);
  process.exit(1);
}
