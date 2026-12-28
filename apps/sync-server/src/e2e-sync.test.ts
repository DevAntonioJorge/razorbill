import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FakeClock,
  HttpSyncTransport,
  InMemoryFileSystemAdapter,
  InMemoryMetaStore,
  LocalIndex,
  SyncEngine,
  rewriteWikilinksForRename,
  type SyncSummary,
} from "@razorbill/core";
import { ChangesResponseSchema, HealthResponseSchema } from "@razorbill/protocol";

import { createSyncDatabase, type DeviceRecord, type SyncDatabase } from "./db.ts";
import { createSyncServer, type SyncServerInstance } from "./server.ts";

const SERVER_ENTRY = fileURLToPath(new URL("./index.ts", import.meta.url));
const LISTENING_PATTERN = /^razorbill-sync listening on (http:\/\/[^\s]+)/;

const tempDirs: string[] = [];
const activeSubprocesses = new Set<Bun.Subprocess>();

const makeTempDbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "razorbill-e2e-"));
  tempDirs.push(dir);
  return join(dir, "sync.sqlite");
};

interface TestDevice {
  readonly id: string;
  readonly token: string;
  readonly fs: InMemoryFileSystemAdapter;
  readonly meta: InMemoryMetaStore;
  readonly clock: FakeClock;
  readonly transport: HttpSyncTransport;
  readonly engine: SyncEngine;
}

const createTestDevice = (
  db: SyncDatabase,
  serverUrl: string,
  label: string,
  initialMs: number,
): TestDevice => {
  const created = db.createDevice(label);
  const clock = new FakeClock(initialMs);
  const fs = new InMemoryFileSystemAdapter({ clock });
  const meta = new InMemoryMetaStore();
  const transport = new HttpSyncTransport({ baseUrl: serverUrl, token: created.token });
  const engine = new SyncEngine({
    fs,
    meta,
    transport,
    clock,
    serverUrl,
    deviceId: created.device.id,
  });

  return {
    id: created.device.id,
    token: created.token,
    fs,
    meta,
    clock,
    transport,
    engine,
  };
};

const createDeviceFromToken = (
  serverUrl: string,
  deviceId: string,
  token: string,
  initialMs: number,
): TestDevice => {
  const clock = new FakeClock(initialMs);
  const fs = new InMemoryFileSystemAdapter({ clock });
  const meta = new InMemoryMetaStore();
  const transport = new HttpSyncTransport({ baseUrl: serverUrl, token });
  const engine = new SyncEngine({
    fs,
    meta,
    transport,
    clock,
    serverUrl,
    deviceId,
  });

  return {
    id: deviceId,
    token,
    fs,
    meta,
    clock,
    transport,
    engine,
  };
};

const syncOk = async (device: TestDevice): Promise<SyncSummary> => {
  const result = await device.engine.sync();
  if (!result.ok) {
    throw new Error(`Expected sync to succeed for ${device.id}: ${result.error.message}`);
  }
  return result.value;
};

const readOk = async (fs: InMemoryFileSystemAdapter, path: string): Promise<string> => {
  const result = await fs.read(path);
  if (!result.ok) {
    throw new Error(`Expected read("${path}") to succeed: ${result.error.message}`);
  }
  return result.value;
};

const listOk = async (fs: InMemoryFileSystemAdapter): Promise<readonly string[]> => {
  const result = await fs.list();
  if (!result.ok) {
    throw new Error(`Expected list() to succeed: ${result.error.message}`);
  }
  return result.value;
};

const writeOk = async (
  fs: InMemoryFileSystemAdapter,
  path: string,
  content: string,
): Promise<void> => {
  const result = await fs.write(path, content);
  if (!result.ok) {
    throw new Error(`Expected write("${path}") to succeed: ${result.error.message}`);
  }
};

const deleteOk = async (fs: InMemoryFileSystemAdapter, path: string): Promise<void> => {
  const result = await fs.delete(path);
  if (!result.ok) {
    throw new Error(`Expected delete("${path}") to succeed: ${result.error.message}`);
  }
};

const buildLocalIndex = async (device: TestDevice): Promise<LocalIndex> => {
  const index = new LocalIndex();
  const metas = await device.meta.listNoteMeta();
  for (const noteMeta of metas) {
    if (noteMeta.deleted) {
      continue;
    }
    const content = await readOk(device.fs, noteMeta.path);
    index.upsert({
      noteId: noteMeta.noteId,
      path: noteMeta.path,
      content,
    });
  }
  return index;
};

const withServer = async (
  run: (ctx: { db: SyncDatabase; instance: SyncServerInstance }) => Promise<void>,
): Promise<void> => {
  const dbPath = makeTempDbPath();
  let serverTime = 1_760_000_000_000;
  const db = createSyncDatabase(dbPath, {
    now: () => {
      serverTime += 1000;
      return serverTime;
    },
  });
  const instance = createSyncServer({ db, hostname: "127.0.0.1", port: 0 });
  try {
    await run({ db, instance });
  } finally {
    await instance.stop(true);
  }
};

interface RunningServeProcess {
  readonly proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  readonly url: string;
  readonly stopWithSigterm: () => Promise<number>;
}

const readLineFromStream = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        return buffer;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const newlineIndex = buffer.indexOf("\n");
      if (newlineIndex !== -1) {
        return buffer.slice(0, newlineIndex).trim();
      }
    }
  } finally {
    reader.releaseLock();
  }
};

const startServeProcess = async (dbPath: string): Promise<RunningServeProcess> => {
  const proc = Bun.spawn([process.execPath, SERVER_ENTRY, "serve"], {
    env: {
      ...process.env,
      RAZORBILL_DB: dbPath,
      RAZORBILL_HOST: "127.0.0.1",
      RAZORBILL_PORT: "0",
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  activeSubprocesses.add(proc);

  const firstLine = await readLineFromStream(proc.stdout);
  const match = LISTENING_PATTERN.exec(firstLine);
  if (match?.[1] === undefined) {
    const stderrText = await new Response(proc.stderr).text();
    proc.kill("SIGKILL");
    await proc.exited;
    activeSubprocesses.delete(proc);
    throw new Error(`Server failed to start. stdout="${firstLine}" stderr="${stderrText}"`);
  }

  const url = match[1];
  let stopped = false;

  const stopWithSigterm = async (): Promise<number> => {
    if (stopped) {
      return proc.exited;
    }
    stopped = true;
    proc.kill("SIGTERM");
    const exitCode = await proc.exited;
    activeSubprocesses.delete(proc);
    return exitCode;
  };

  return { proc, url, stopWithSigterm };
};

const isDeviceRecord = (value: unknown): value is DeviceRecord => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "id" in value &&
    typeof value.id === "string" &&
    "label" in value &&
    typeof value.label === "string" &&
    "tokenPrefix" in value &&
    typeof value.tokenPrefix === "string" &&
    "lastCursor" in value &&
    typeof value.lastCursor === "number" &&
    "createdAt" in value &&
    typeof value.createdAt === "number" &&
    "lastSeenAt" in value &&
    (value.lastSeenAt === null || typeof value.lastSeenAt === "number") &&
    "revokedAt" in value &&
    (value.revokedAt === null || typeof value.revokedAt === "number")
  );
};

const runCliSubprocess = async (
  dbPath: string,
  args: readonly string[],
): Promise<{ exitCode: number; stdout: string; stderr: string }> => {
  const proc = Bun.spawn([process.execPath, SERVER_ENTRY, ...args], {
    env: {
      ...process.env,
      RAZORBILL_DB: dbPath,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
};

afterEach(async () => {
  for (const proc of activeSubprocesses) {
    proc.kill("SIGKILL");
    await proc.exited;
    activeSubprocesses.delete(proc);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("end-to-end multi-device HTTP sync", () => {
  it("syncs create, edit, in-app rename with Wikilink rewrite, and Tombstone delete without resurrection", async () => {
    await withServer(async ({ db, instance }) => {
      const deviceA = createTestDevice(db, instance.url, "Desktop A", 1_760_000_000_000);
      const deviceB = createTestDevice(db, instance.url, "Android B", 1_760_000_000_000);

      await writeOk(deviceA.fs, "notes/alpha.md", "# Alpha\n\nInitial alpha body.\n");
      await writeOk(
        deviceA.fs,
        "notes/index.md",
        "# Index\n\nSee [[notes/alpha|Alpha]] for details.\n",
      );

      const pushA1 = await syncOk(deviceA);
      expect(pushA1.pushed).toBe(2);

      const pullB1 = await syncOk(deviceB);
      expect(pullB1.pulled).toBe(2);
      expect(await listOk(deviceB.fs)).toEqual(["notes/alpha.md", "notes/index.md"]);
      expect(await readOk(deviceB.fs, "notes/alpha.md")).toBe("# Alpha\n\nInitial alpha body.\n");
      expect(await readOk(deviceB.fs, "notes/index.md")).toBe(
        "# Index\n\nSee [[notes/alpha|Alpha]] for details.\n",
      );

      const indexB1 = await buildLocalIndex(deviceB);
      const backlinksBefore = indexB1.getBacklinks("notes/alpha.md");
      expect(backlinksBefore).toHaveLength(1);
      expect(backlinksBefore[0]?.sourcePath).toBe("notes/index.md");
      expect(backlinksBefore[0]?.alias).toBe("Alpha");

      // Edit alpha on Device A, then perform an in-app rename and rewrite Wikilinks
      await writeOk(deviceA.fs, "notes/alpha.md", "# Alpha\n\nUpdated alpha body.\n");
      await syncOk(deviceA);

      const alphaMeta = (await deviceA.meta.listNoteMeta()).find(
        (m) => !m.deleted && m.path === "notes/alpha.md",
      );
      expect(alphaMeta).toBeDefined();
      const alphaNoteId = alphaMeta?.noteId ?? "";

      const renameResult = await deviceA.engine.renameNote(alphaNoteId, "notes/alpha-renamed.md");
      expect(renameResult.ok).toBe(true);

      const indexContent = await readOk(deviceA.fs, "notes/index.md");
      const rewrittenIndex = rewriteWikilinksForRename(
        indexContent,
        "notes/alpha.md",
        "notes/alpha-renamed.md",
      );
      expect(rewrittenIndex).toBe("# Index\n\nSee [[notes/alpha-renamed|Alpha]] for details.\n");
      await writeOk(deviceA.fs, "notes/index.md", rewrittenIndex);

      const pushA2 = await syncOk(deviceA);
      expect(pushA2.pushed).toBe(2);

      await syncOk(deviceB);
      expect(await listOk(deviceB.fs)).toEqual(["notes/alpha-renamed.md", "notes/index.md"]);
      expect(await readOk(deviceB.fs, "notes/alpha-renamed.md")).toBe(
        "# Alpha\n\nUpdated alpha body.\n",
      );
      expect(await readOk(deviceB.fs, "notes/index.md")).toBe(
        "# Index\n\nSee [[notes/alpha-renamed|Alpha]] for details.\n",
      );

      const indexB2 = await buildLocalIndex(deviceB);
      expect(indexB2.getBacklinks("notes/alpha.md")).toHaveLength(0);
      const backlinksAfter = indexB2.getBacklinks("notes/alpha-renamed.md");
      expect(backlinksAfter).toHaveLength(1);
      expect(backlinksAfter[0]?.sourcePath).toBe("notes/index.md");
      expect(backlinksAfter[0]?.raw).toBe("[[notes/alpha-renamed|Alpha]]");

      // Device B deletes the renamed Note (Tombstone)
      await deleteOk(deviceB.fs, "notes/alpha-renamed.md");
      const pushBDelete = await syncOk(deviceB);
      expect(pushBDelete.pushed).toBe(1);
      expect(pushBDelete.deleted).toBe(1);

      // Device A pulls the Tombstone and removes the local file
      const pullADelete = await syncOk(deviceA);
      expect(pullADelete.deleted).toBe(1);
      expect(await listOk(deviceA.fs)).toEqual(["notes/index.md"]);

      // A subsequent sync from Device A must NOT resurrect the deleted Note
      const resyncA = await syncOk(deviceA);
      expect(resyncA.pushed).toBe(0);
      expect(resyncA.pulled).toBe(0);
      expect(await listOk(deviceA.fs)).toEqual(["notes/index.md"]);

      const serverChangesRes = await fetch(`${instance.url}/v1/changes?since=0`, {
        headers: { authorization: `Bearer ${deviceB.token}` },
      });
      expect(serverChangesRes.status).toBe(200);
      const serverChanges = ChangesResponseSchema.parse(await serverChangesRes.json());
      const alphaHistory = serverChanges.changes.filter((entry) => entry.noteId === alphaNoteId);
      expect(alphaHistory.at(-1)?.deleted).toBe(true);
    });
  });

  it("converges cleanly on concurrent non-overlapping edits using client 3-way merge", async () => {
    await withServer(async ({ db, instance }) => {
      const deviceA = createTestDevice(db, instance.url, "Laptop A", 1_760_000_100_000);
      const deviceB = createTestDevice(db, instance.url, "Phone B", 1_760_000_100_000);

      const baseContent = [
        "# Shared Roadmap",
        "",
        "Top paragraph original.",
        "",
        "Middle paragraph line one.",
        "Middle paragraph line two.",
        "Middle paragraph line three.",
        "",
        "Bottom paragraph original.",
        "",
      ].join("\n");

      await writeOk(deviceA.fs, "roadmap.md", baseContent);
      await syncOk(deviceA);
      await syncOk(deviceB);

      // Offline divergent edits on separate paragraphs
      const editedByA = baseContent.replace(
        "Top paragraph original.",
        "Top paragraph edited by Device A.",
      );
      const editedByB = baseContent.replace(
        "Bottom paragraph original.",
        "Bottom paragraph edited by Device B.",
      );
      await writeOk(deviceA.fs, "roadmap.md", editedByA);
      await writeOk(deviceB.fs, "roadmap.md", editedByB);

      const summaryA1 = await syncOk(deviceA);
      expect(summaryA1.pushed).toBe(1);

      const summaryB = await syncOk(deviceB);
      expect(summaryB.merged).toBe(1);
      expect(summaryB.conflicts).toBe(0);
      expect(summaryB.conflictCopies).toEqual([]);
      expect(summaryB.pushed).toBe(1);

      const summaryA2 = await syncOk(deviceA);
      expect(summaryA2.pulled).toBe(1);
      expect(summaryA2.conflicts).toBe(0);

      const expectedMerged = [
        "# Shared Roadmap",
        "",
        "Top paragraph edited by Device A.",
        "",
        "Middle paragraph line one.",
        "Middle paragraph line two.",
        "Middle paragraph line three.",
        "",
        "Bottom paragraph edited by Device B.",
        "",
      ].join("\n");

      expect(await listOk(deviceA.fs)).toEqual(["roadmap.md"]);
      expect(await listOk(deviceB.fs)).toEqual(["roadmap.md"]);
      expect(await readOk(deviceA.fs, "roadmap.md")).toBe(expectedMerged);
      expect(await readOk(deviceB.fs, "roadmap.md")).toBe(expectedMerged);
    });
  });

  it("creates a Conflict Copy preserving divergent bytes on conflicting concurrent edits", async () => {
    await withServer(async ({ db, instance }) => {
      const deviceA = createTestDevice(db, instance.url, "Laptop A", 1_760_000_200_000);
      const deviceB = createTestDevice(db, instance.url, "Phone B", 1_760_000_200_000);

      const baseContent = "# Meeting\n\nDecision: pending\n";
      await writeOk(deviceA.fs, "meeting.md", baseContent);
      await syncOk(deviceA);
      await syncOk(deviceB);

      const contentA = "# Meeting\n\nDecision: ship on Tuesday\n";
      const contentB = "# Meeting\n\nDecision: ship on Thursday with full checklist\n";

      await writeOk(deviceA.fs, "meeting.md", contentA);
      await writeOk(deviceB.fs, "meeting.md", contentB);

      await syncOk(deviceA);

      const summaryB = await syncOk(deviceB);
      expect(summaryB.conflicts).toBe(1);
      expect(summaryB.conflictCopies).toHaveLength(1);
      const conflictPath = summaryB.conflictCopies[0] ?? "";
      expect(conflictPath).toMatch(/^meeting \(conflict .+ .+\)\.md$/);

      await syncOk(deviceA);

      const pathsA = await listOk(deviceA.fs);
      const pathsB = await listOk(deviceB.fs);
      expect(pathsA).toEqual(pathsB);
      expect(pathsA).toHaveLength(2);
      expect(pathsA).toContain("meeting.md");
      expect(pathsA).toContain(conflictPath);

      expect(await readOk(deviceA.fs, "meeting.md")).toBe(contentA);
      expect(await readOk(deviceB.fs, "meeting.md")).toBe(contentA);
      expect(await readOk(deviceA.fs, conflictPath)).toBe(contentB);
      expect(await readOk(deviceB.fs, conflictPath)).toBe(contentB);
    });
  });

  it("immediately rejects a revoked Device Token with 401 without affecting other Devices", async () => {
    await withServer(async ({ db, instance }) => {
      const deviceA = createTestDevice(db, instance.url, "Desktop A", 1_760_000_300_000);
      const deviceB = createTestDevice(db, instance.url, "Lost Phone B", 1_760_000_300_000);

      await writeOk(deviceA.fs, "welcome.md", "# Welcome\n");
      await syncOk(deviceA);
      await syncOk(deviceB);

      const revoked = db.revokeDevice(deviceB.id);
      expect(revoked?.revokedAt).not.toBeNull();

      await writeOk(deviceB.fs, "unauthorized.md", "should not sync");
      const failedB = await deviceB.engine.sync();
      expect(failedB.ok).toBe(false);
      if (!failedB.ok) {
        expect(failedB.error._tag).toBe("UnauthorizedError");
      }

      await writeOk(deviceA.fs, "after-revoke.md", "# Still Syncing\n");
      const summaryA = await syncOk(deviceA);
      expect(summaryA.pushed).toBe(1);
    });
  });

  it("preserves Notes, Revisions, cursors, and Device Tokens across SIGTERM and restart", async () => {
    const dbPath = makeTempDbPath();

    const createA = await runCliSubprocess(dbPath, ["token:create", "Device A"]);
    expect(createA.exitCode).toBe(0);
    const idA = createA.stdout
      .split("\n")
      .find((line) => line.startsWith("id: "))
      ?.slice("id: ".length)
      .trim();
    const tokenA = createA.stdout
      .split("\n")
      .find((line) => line.startsWith("token: "))
      ?.slice("token: ".length)
      .trim();

    const createB = await runCliSubprocess(dbPath, ["token:create", "Device B"]);
    expect(createB.exitCode).toBe(0);
    const idB = createB.stdout
      .split("\n")
      .find((line) => line.startsWith("id: "))
      ?.slice("id: ".length)
      .trim();
    const tokenB = createB.stdout
      .split("\n")
      .find((line) => line.startsWith("token: "))
      ?.slice("token: ".length)
      .trim();

    expect(idA).toBeDefined();
    expect(tokenA).toBeDefined();
    expect(idB).toBeDefined();
    expect(tokenB).toBeDefined();

    const resolvedIdA = idA ?? "";
    const resolvedTokenA = tokenA ?? "";
    const resolvedIdB = idB ?? "";
    const resolvedTokenB = tokenB ?? "";

    const server1 = await startServeProcess(dbPath);
    let persistedNoteId = "";
    try {
      const healthRes1 = await fetch(`${server1.url}/health`);
      expect(healthRes1.status).toBe(200);
      const health1 = HealthResponseSchema.parse(await healthRes1.json());
      expect(health1.ok).toBe(true);
      expect(health1.journalMode).toBe("wal");

      const deviceA = createDeviceFromToken(
        server1.url,
        resolvedIdA,
        resolvedTokenA,
        1_760_000_400_000,
      );
      await writeOk(deviceA.fs, "journal/day-1.md", "# Day 1\n\nFirst entry.\n");
      await syncOk(deviceA);

      await writeOk(deviceA.fs, "journal/day-1.md", "# Day 1\n\nSecond revision.\n");
      await syncOk(deviceA);

      const metasA = await deviceA.meta.listNoteMeta();
      persistedNoteId = metasA[0]?.noteId ?? "";
      expect(persistedNoteId.length).toBeGreaterThan(0);

      // Advance Device A's server-side cursor by pulling through rev 2
      const changesA = await deviceA.transport.getChanges(0, 100);
      expect(changesA.ok).toBe(true);
      if (changesA.ok) {
        expect(changesA.value.cursor).toBe(2);
      }

      const exitCode1 = await server1.stopWithSigterm();
      expect(exitCode1).toBe(0);
    } finally {
      await server1.stopWithSigterm();
    }

    // Restart server subprocess against the exact same SQLite database file
    const server2 = await startServeProcess(dbPath);
    try {
      const deviceB = createDeviceFromToken(
        server2.url,
        resolvedIdB,
        resolvedTokenB,
        1_760_000_400_000,
      );
      const summaryB = await syncOk(deviceB);
      expect(summaryB.pulled).toBe(2);
      expect(summaryB.cursor).toBe(2);
      expect(await listOk(deviceB.fs)).toEqual(["journal/day-1.md"]);
      expect(await readOk(deviceB.fs, "journal/day-1.md")).toBe("# Day 1\n\nSecond revision.\n");

      // Both Revisions are preserved and stale baseRev still conflicts
      const changesRes = await fetch(`${server2.url}/v1/changes?since=0`, {
        headers: { authorization: `Bearer ${resolvedTokenB}` },
      });
      expect(changesRes.status).toBe(200);
      const changes = ChangesResponseSchema.parse(await changesRes.json());
      expect(changes.cursor).toBe(2);
      expect(changes.changes.map((c) => c.rev)).toEqual([1, 2]);
      expect(changes.changes[0]?.content).toBe("# Day 1\n\nFirst entry.\n");
      expect(changes.changes[1]?.content).toBe("# Day 1\n\nSecond revision.\n");

      const stalePutRes = await fetch(`${server2.url}/v1/notes/${persistedNoteId}`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${resolvedTokenA}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          path: "journal/day-1.md",
          baseRev: 1,
          encoding: "plain",
          content: "stale write after restart",
        }),
      });
      expect(stalePutRes.status).toBe(409);

      const exitCode2 = await server2.stopWithSigterm();
      expect(exitCode2).toBe(0);
    } finally {
      await server2.stopWithSigterm();
    }

    // Persisted device cursors remain intact in token:list after shutdown
    const listed = await runCliSubprocess(dbPath, ["token:list"]);
    expect(listed.exitCode).toBe(0);
    const parsedDevices: unknown = JSON.parse(listed.stdout);
    expect(Array.isArray(parsedDevices)).toBe(true);
    if (Array.isArray(parsedDevices) && parsedDevices.every(isDeviceRecord)) {
      const recordA = parsedDevices.find((d) => d.id === resolvedIdA);
      const recordB = parsedDevices.find((d) => d.id === resolvedIdB);
      expect(recordA?.lastCursor).toBe(2);
      expect(recordB?.lastCursor).toBe(2);
      expect(recordA?.revokedAt).toBeNull();
      expect(recordB?.revokedAt).toBeNull();
    }
  });
});
