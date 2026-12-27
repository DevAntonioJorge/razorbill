// PROTOTYPE / THROWAWAY — Spike 2: External desktop rename heuristic vs delete+create
// Question: Over real Linux fs.watch events in a scratch Vault, how accurately does a
// short-window content-hash heuristic classify external renames compared to always
// emitting delete+create (Tombstone + new Nota)?

import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

type RawEvent = {
  ts: number;
  eventType: string;
  relPath: string;
};

type Snapshot = Map<string, { content: string; hash: string; bytes: number; noteId: string }>;

type Classification =
  | { kind: "rename"; from: string; to: string; noteId: string }
  | { kind: "update"; path: string; noteId: string }
  | { kind: "create"; path: string; newNoteId: string }
  | { kind: "delete"; path: string; noteId: string };

type ExpectedOutcome =
  | { type: "rename"; from: string; to: string }
  | { type: "rename-many"; pairs: Array<[string, string]> }
  | { type: "copy"; source: string; copy: string }
  | { type: "update"; path: string }
  | { type: "delete-and-create"; deleted: string; created: string }
  | { type: "swap"; a: string; b: string }
  | { type: "duplicate-delete"; deleted: string; remaining: string }
  | { type: "rename-chain"; from: string; to: string };

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function walkVault(root: string): Map<string, { content: string; hash: string; bytes: number }> {
  const out = new Map<string, { content: string; hash: string; bytes: number }>();
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        visit(full);
      } else if (entry.endsWith(".md")) {
        const content = readFileSync(full, "utf8");
        out.set(relative(root, full).replace(/\\/g, "/"), {
          content,
          hash: sha256(content),
          bytes: Buffer.byteLength(content, "utf8"),
        });
      }
    }
  };
  visit(root);
  return out;
}

function classify(
  before: Snapshot,
  after: Map<string, { content: string; hash: string; bytes: number }>,
  strategy: "always-delete-create" | "naive-hash" | "guarded-hash",
  minBytes = 32,
): Classification[] {
  const deleted: Array<{ path: string; hash: string; bytes: number; noteId: string }> = [];
  const created: Array<{ path: string; hash: string; bytes: number }> = [];
  const results: Classification[] = [];

  for (const [path, prev] of before) {
    const cur = after.get(path);
    if (!cur) {
      deleted.push({ path, hash: prev.hash, bytes: prev.bytes, noteId: prev.noteId });
    } else if (cur.hash !== prev.hash) {
      results.push({ kind: "update", path, noteId: prev.noteId });
    }
  }

  for (const [path, cur] of after) {
    if (!before.has(path)) {
      created.push({ path, hash: cur.hash, bytes: cur.bytes });
    }
  }

  if (strategy === "always-delete-create") {
    for (const d of deleted) results.push({ kind: "delete", path: d.path, noteId: d.noteId });
    for (const c of created) results.push({ kind: "create", path: c.path, newNoteId: `new_${c.path}` });
    return results;
  }

  const matchedDeleted = new Set<string>();
  const matchedCreated = new Set<string>();

  if (strategy === "naive-hash") {
    // First-match by hash (order-dependent — classic naive implementation)
    for (const d of deleted) {
      const c = created.find((x) => !matchedCreated.has(x.path) && x.hash === d.hash);
      if (c) {
        matchedDeleted.add(d.path);
        matchedCreated.add(c.path);
        results.push({ kind: "rename", from: d.path, to: c.path, noteId: d.noteId });
      }
    }
  } else {
    // Guarded hash: only match when bytes >= minBytes AND hash is unique among deleted & created
    // AND hash did not already exist in the surviving vault before the window (copy+delete guard).
    const delByHash = new Map<string, typeof deleted>();
    const creByHash = new Map<string, typeof created>();

    for (const d of deleted) {
      const arr = delByHash.get(d.hash) ?? [];
      arr.push(d);
      delByHash.set(d.hash, arr);
    }
    for (const c of created) {
      const arr = creByHash.get(c.hash) ?? [];
      arr.push(c);
      creByHash.set(c.hash, arr);
    }

    for (const [hash, dList] of delByHash) {
      const cList = creByHash.get(hash) ?? [];
      const survivingSameHash = [...after.entries()].filter(
        ([path, entry]) => entry.hash === hash && !cList.some((c) => c.path === path),
      ).length;

      if (
        dList.length === 1 &&
        cList.length === 1 &&
        dList[0].bytes >= minBytes &&
        survivingSameHash === 0
      ) {
        const d = dList[0];
        const c = cList[0];
        matchedDeleted.add(d.path);
        matchedCreated.add(c.path);
        results.push({ kind: "rename", from: d.path, to: c.path, noteId: d.noteId });
      }
    }
  }

  for (const d of deleted) {
    if (!matchedDeleted.has(d.path)) {
      results.push({ kind: "delete", path: d.path, noteId: d.noteId });
    }
  }
  for (const c of created) {
    if (!matchedCreated.has(c.path)) {
      results.push({ kind: "create", path: c.path, newNoteId: `new_${c.path}` });
    }
  }

  return results;
}

function evaluate(expected: ExpectedOutcome, got: Classification[]): { verdict: "OK" | "LOST_ID" | "FALSE_POS" | "MISS"; note: string } {
  const renames = got.filter((x): x is Extract<Classification, { kind: "rename" }> => x.kind === "rename");
  const updates = got.filter((x): x is Extract<Classification, { kind: "update" }> => x.kind === "update");
  const deletes = got.filter((x): x is Extract<Classification, { kind: "delete" }> => x.kind === "delete");
  const creates = got.filter((x): x is Extract<Classification, { kind: "create" }> => x.kind === "create");

  switch (expected.type) {
    case "rename":
    case "rename-chain":
      if (renames.length === 1 && renames[0].from === expected.from && renames[0].to === expected.to) {
        return { verdict: "OK", note: `preserved ${renames[0].noteId}` };
      }
      if (deletes.some((d) => d.path === expected.from) && creates.some((c) => c.path === expected.to)) {
        return { verdict: "LOST_ID", note: "split into delete+create" };
      }
      return { verdict: "MISS", note: JSON.stringify(got) };

    case "rename-many": {
      const okPairs = expected.pairs.filter(([f, t]) => renames.some((r) => r.from === f && r.to === t)).length;
      const badPairs = renames.filter((r) => !expected.pairs.some(([f, t]) => f === r.from && t === r.to)).length;
      if (badPairs > 0) return { verdict: "FALSE_POS", note: `${okPairs}/${expected.pairs.length} ok, ${badPairs} wrong match` };
      if (okPairs === expected.pairs.length) return { verdict: "OK", note: `all ${okPairs} pairs preserved` };
      return { verdict: "LOST_ID", note: `${okPairs}/${expected.pairs.length} preserved; rest delete+create` };
    }

    case "copy":
      if (renames.length === 0 && deletes.length === 0 && creates.some((c) => c.path === expected.copy)) {
        return { verdict: "OK", note: "copy detected as new note" };
      }
      return { verdict: "FALSE_POS", note: JSON.stringify(got) };

    case "update":
      if (updates.some((u) => u.path === expected.path) && deletes.length === 0 && creates.length === 0) {
        return { verdict: "OK", note: "in-place update preserved noteId" };
      }
      return { verdict: "MISS", note: JSON.stringify(got) };

    case "delete-and-create":
      // Two unrelated notes that happen to share identical short/empty content
      if (renames.length > 0) {
        return { verdict: "FALSE_POS", note: `merged unrelated ${renames[0].from} -> ${renames[0].to}` };
      }
      if (deletes.some((d) => d.path === expected.deleted) && creates.some((c) => c.path === expected.created)) {
        return { verdict: "OK", note: "kept distinct (delete+create)" };
      }
      return { verdict: "MISS", note: JSON.stringify(got) };

    case "swap":
      // Filesystem snapshot only sees changed content at same paths
      if (updates.length === 2 && deletes.length === 0 && creates.length === 0) {
        return { verdict: "LOST_ID", note: "snapshot sees 2 updates (identities swapped)" };
      }
      return { verdict: "MISS", note: JSON.stringify(got) };

    case "duplicate-delete":
      if (renames.length > 0) return { verdict: "FALSE_POS", note: `wrongly renamed ${renames[0].from} -> ${renames[0].to}` };
      if (deletes.some((d) => d.path === expected.deleted) && creates.some((c) => c.path === expected.remaining)) {
        return { verdict: "OK", note: "did not guess identity across copy+delete" };
      }
      return { verdict: "MISS", note: JSON.stringify(got) };
  }
}

interface Scenario {
  id: string;
  label: string;
  initial: Record<string, string>;
  run: (vaultDir: string) => Promise<void>;
  expected: ExpectedOutcome;
}

const LONG_A = "# Architecture Notes\n\nLocal-first markdown vault with revision hash sync and 3-way client merge.\n";
const LONG_B = "# Weekly Review\n\n- Check sync latency on mobile\n- Validate Bun sqlite WAL checkpoint behavior\n";
const SHORT_STUB = "# Todo\n";

const scenarios: Scenario[] = [
  {
    id: "S1",
    label: "mv same folder (unchanged)",
    initial: { "alpha.md": LONG_A },
    run: async (dir) => {
      renameSync(join(dir, "alpha.md"), join(dir, "alpha-renamed.md"));
    },
    expected: { type: "rename", from: "alpha.md", to: "alpha-renamed.md" },
  },
  {
    id: "S2",
    label: "mv into subfolder (unchanged)",
    initial: { "alpha.md": LONG_A },
    run: async (dir) => {
      mkdirSync(join(dir, "archive"), { recursive: true });
      renameSync(join(dir, "alpha.md"), join(dir, "archive/alpha.md"));
    },
    expected: { type: "rename", from: "alpha.md", to: "archive/alpha.md" },
  },
  {
    id: "S3",
    label: "mv + immediate edit (20ms later)",
    initial: { "alpha.md": LONG_A },
    run: async (dir) => {
      renameSync(join(dir, "alpha.md"), join(dir, "beta.md"));
      await sleep(20);
      writeFileSync(join(dir, "beta.md"), `${LONG_A}\nAdded line immediately after move.\n`);
    },
    expected: { type: "rename", from: "alpha.md", to: "beta.md" },
  },
  {
    id: "S4",
    label: "cp duplicate (must NOT rename)",
    initial: { "alpha.md": LONG_A },
    run: async (dir) => {
      copyFileSync(join(dir, "alpha.md"), join(dir, "alpha-copy.md"));
    },
    expected: { type: "copy", source: "alpha.md", copy: "alpha-copy.md" },
  },
  {
    id: "S5",
    label: "rm + create unrelated short stub",
    initial: { "old-scratch.md": SHORT_STUB },
    run: async (dir) => {
      unlinkSync(join(dir, "old-scratch.md"));
      writeFileSync(join(dir, "new-scratch.md"), SHORT_STUB);
    },
    expected: { type: "delete-and-create", deleted: "old-scratch.md", created: "new-scratch.md" },
  },
  {
    id: "S6",
    label: "rm empty + create unrelated empty",
    initial: { "empty-old.md": "" },
    run: async (dir) => {
      unlinkSync(join(dir, "empty-old.md"));
      writeFileSync(join(dir, "empty-new.md"), "");
    },
    expected: { type: "delete-and-create", deleted: "empty-old.md", created: "empty-new.md" },
  },
  {
    id: "S7",
    label: "cp to new name + rm original (ambiguous w/ surviving copy)",
    initial: { "orig.md": LONG_A, "existing-clone.md": LONG_A },
    run: async (dir) => {
      unlinkSync(join(dir, "orig.md"));
      writeFileSync(join(dir, "new-name.md"), LONG_A);
    },
    expected: { type: "duplicate-delete", deleted: "orig.md", remaining: "new-name.md" },
  },
  {
    id: "S8",
    label: "atomic editor save (tmp write + rename over)",
    initial: { "alpha.md": LONG_A },
    run: async (dir) => {
      writeFileSync(join(dir, ".alpha.md.tmp"), `${LONG_A}\nUpdated atomically.\n`);
      renameSync(join(dir, ".alpha.md.tmp"), join(dir, "alpha.md"));
    },
    expected: { type: "update", path: "alpha.md" },
  },
  {
    id: "S9",
    label: "batch move (git checkout style: 2 unique + 2 identical short)",
    initial: {
      "n1.md": LONG_A,
      "n2.md": LONG_B,
      "s1.md": SHORT_STUB,
      "s2.md": SHORT_STUB,
    },
    run: async (dir) => {
      mkdirSync(join(dir, "moved"), { recursive: true });
      renameSync(join(dir, "n1.md"), join(dir, "moved/n1.md"));
      renameSync(join(dir, "n2.md"), join(dir, "moved/n2.md"));
      renameSync(join(dir, "s1.md"), join(dir, "moved/s2.md"));
      renameSync(join(dir, "s2.md"), join(dir, "moved/s1.md"));
    },
    expected: {
      type: "rename-many",
      pairs: [
        ["n1.md", "moved/n1.md"],
        ["n2.md", "moved/n2.md"],
        ["s1.md", "moved/s2.md"],
        ["s2.md", "moved/s1.md"],
      ],
    },
  },
  {
    id: "S10",
    label: "rapid rename chain (a -> b -> c)",
    initial: { "a.md": LONG_A },
    run: async (dir) => {
      renameSync(join(dir, "a.md"), join(dir, "b.md"));
      await sleep(10);
      renameSync(join(dir, "b.md"), join(dir, "c.md"));
    },
    expected: { type: "rename-chain", from: "a.md", to: "c.md" },
  },
  {
    id: "S11",
    label: "swap two filenames (a <-> b)",
    initial: { "a.md": LONG_A, "b.md": LONG_B },
    run: async (dir) => {
      renameSync(join(dir, "a.md"), join(dir, ".swap.tmp"));
      renameSync(join(dir, "b.md"), join(dir, "a.md"));
      renameSync(join(dir, ".swap.tmp"), join(dir, "b.md"));
    },
    expected: { type: "swap", a: "a.md", b: "b.md" },
  },
];

async function runScenario(scenario: Scenario) {
  const root = mkdtempSync(join(tmpdir(), `razorbill-rename-${scenario.id}-`));
  const rawEvents: RawEvent[] = [];
  const startTs = Date.now();

  try {
    for (const [rel, content] of Object.entries(scenario.initial)) {
      const full = join(root, rel);
      const dir = join(full, "..");
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(full, content);
    }

    const beforeWalk = walkVault(root);
    const beforeSnapshot: Snapshot = new Map();
    let idx = 1;
    for (const [path, info] of beforeWalk) {
      beforeSnapshot.set(path, { ...info, noteId: `note_${idx++}` });
    }

    const watcher = watch(root, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      rawEvents.push({
        ts: Date.now() - startTs,
        eventType,
        relPath: filename.toString().replace(/\\/g, "/"),
      });
    });

    await sleep(30);
    await scenario.run(root);
    // Debounce / settle window matching a typical 300ms watcher window
    await sleep(300);
    watcher.close();

    const afterWalk = walkVault(root);

    const aRes = evaluate(scenario.expected, classify(beforeSnapshot, afterWalk, "always-delete-create"));
    const bRes = evaluate(scenario.expected, classify(beforeSnapshot, afterWalk, "naive-hash"));
    const cRes = evaluate(scenario.expected, classify(beforeSnapshot, afterWalk, "guarded-hash"));

    return {
      id: scenario.id,
      label: scenario.label,
      fsEvents: rawEvents.map((e) => `${e.eventType}:${e.relPath}`).join(", "),
      alwaysDelCreate: aRes,
      naiveHash: bRes,
      guardedHash: cRes,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const results = [];
for (const s of scenarios) {
  results.push(await runScenario(s));
}

console.log("=== Spike 2: External Rename Classification (real fs.watch, 300ms window) ===\n");
for (const r of results) {
  console.log(`${r.id} — ${r.label}`);
  console.log(`  fs.watch: ${r.fsEvents || "(none)"}`);
  console.log(`  A always-del+create : ${r.alwaysDelCreate.verdict.padEnd(9)} | ${r.alwaysDelCreate.note}`);
  console.log(`  B naive-hash        : ${r.naiveHash.verdict.padEnd(9)} | ${r.naiveHash.note}`);
  console.log(`  C guarded-hash      : ${r.guardedHash.verdict.padEnd(9)} | ${r.guardedHash.note}`);
}

const count = (key: "alwaysDelCreate" | "naiveHash" | "guardedHash", v: string) =>
  results.filter((r) => r[key].verdict === v).length;

console.log("\n=== Summary (out of " + results.length + " scenarios) ===");
for (const [label, key] of [
  ["A always-del+create", "alwaysDelCreate"],
  ["B naive-hash       ", "naiveHash"],
  ["C guarded-hash     ", "guardedHash"],
] as const) {
  console.log(
    `${label}: OK=${count(key, "OK")}  LOST_ID=${count(key, "LOST_ID")}  FALSE_POS=${count(key, "FALSE_POS")}  MISS=${count(key, "MISS")}`,
  );
}
