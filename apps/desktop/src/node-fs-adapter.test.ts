import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { FakeClock } from "@razorbill/core";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { NodeFileSystemAdapter, isAllowedVaultMarkdownPath } from "./node-fs-adapter.ts";

describe("NodeFileSystemAdapter", () => {
  let rootDir: string;
  let outsideDir: string;
  let clock: FakeClock;
  let fsAdapter: NodeFileSystemAdapter;

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "razorbill-desktop-vault-"));
    outsideDir = await mkdtemp(path.join(tmpdir(), "razorbill-desktop-outside-"));
    clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    fsAdapter = new NodeFileSystemAdapter({
      vaultRoot: rootDir,
      clock,
      selfWriteWindowMs: 500,
    });
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  });

  it("writes atomically without leftover .tmp files and reads back UTF-8 content", async () => {
    const writeRes = await fsAdapter.write("projects/Alpha.md", "# Alpha\n\nOlá mundo!");
    expect(writeRes.ok).toBe(true);

    const readRes = await fsAdapter.read("projects/Alpha.md");
    expect(readRes.ok).toBe(true);
    if (readRes.ok) {
      expect(readRes.value).toBe("# Alpha\n\nOlá mundo!");
    }

    const dirEntries = await readdir(path.join(rootDir, "projects"));
    expect(dirEntries).toEqual(["Alpha.md"]);
    expect(fsAdapter.isRecentSelfWrite("projects/Alpha.md")).toBe(true);

    clock.advance(501);
    expect(fsAdapter.isRecentSelfWrite("projects/Alpha.md")).toBe(false);
  });

  it("moves, stats, hashes, and deletes notes", async () => {
    const content = "# Move test\n\nSome content long enough to check bytes.";
    expect((await fsAdapter.write("inbox/Draft.md", content)).ok).toBe(true);

    // Same-path move is a no-op
    expect((await fsAdapter.move("inbox/Draft.md", "inbox/Draft.md")).ok).toBe(true);

    expect((await fsAdapter.move("inbox/Draft.md", "archive/2026/Final.md")).ok).toBe(true);
    expect(fsAdapter.isRecentSelfWrite("inbox/Draft.md")).toBe(true);
    expect(fsAdapter.isRecentSelfWrite("archive/2026/Final.md")).toBe(true);

    const oldRead = await fsAdapter.read("inbox/Draft.md");
    expect(oldRead.ok).toBe(false);

    const statRes = await fsAdapter.stat("archive/2026/Final.md");
    expect(statRes.ok).toBe(true);
    if (statRes.ok) {
      expect(statRes.value.path).toBe("archive/2026/Final.md");
      expect(statRes.value.bytes).toBe(Buffer.byteLength(content, "utf8"));
      expect(statRes.value.mtimeMs).toBeGreaterThan(0);
    }

    const expectedHash = createHash("sha256").update(content, "utf8").digest("hex");
    expect(await fsAdapter.hash(content)).toBe(expectedHash);

    expect((await fsAdapter.delete("archive/2026/Final.md")).ok).toBe(true);
    const missingDelete = await fsAdapter.delete("archive/2026/Final.md");
    expect(missingDelete.ok).toBe(false);
    if (!missingDelete.ok) {
      expect(missingDelete.error._tag).toBe("FsError");
      expect(missingDelete.error.operation).toBe("delete");
    }
  });

  it("lists .md files recursively in sorted POSIX order and ignores non-.md, .tmp, dotfiles, and symlinks", async () => {
    await fsAdapter.write("z.md", "# Z");
    await fsAdapter.write("a/b.md", "# B");
    await fsAdapter.write("a/a.md", "# A");

    // Create ignored files and directories directly on disk
    await writeFile(path.join(rootDir, "readme.txt"), "not markdown", "utf8");
    await writeFile(path.join(rootDir, "draft.md.tmp"), "temp", "utf8");
    await writeFile(path.join(rootDir, ".hidden.md"), "hidden", "utf8");
    await symlink(path.join(outsideDir, "outside.md"), path.join(rootDir, "link.md"));

    const listRes = await fsAdapter.list();
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.value).toEqual(["a/a.md", "a/b.md", "z.md"]);
    }
  });

  it("skips uppercase .MD files in list() while listing lowercase .md files", async () => {
    await writeFile(path.join(rootDir, "README.MD"), "# Uppercase", "utf8");
    await writeFile(path.join(rootDir, "note.md"), "# Lowercase", "utf8");

    const listRes = await fsAdapter.list();
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.value).toEqual(["note.md"]);
    }
  });

  it("rejects path traversal, non-.md, hidden paths, and symlink escapes", async () => {
    const invalidPaths = [
      "../escape.md",
      "/abs.md",
      "foo\\bar.md",
      "note.txt",
      ".hidden.md",
      "dir/.secret.md",
      "dir.tmp/note.md",
    ];

    for (const badPath of invalidPaths) {
      const readRes = await fsAdapter.read(badPath);
      expect(readRes.ok).toBe(false);
      const writeRes = await fsAdapter.write(badPath, "blocked");
      expect(writeRes.ok).toBe(false);
    }

    const outsideFile = path.join(outsideDir, "secret.md");
    await writeFile(outsideFile, "top secret", "utf8");
    const linkPath = path.join(rootDir, "symlink.md");
    await symlink(outsideFile, linkPath);

    const symlinkRead = await fsAdapter.read("symlink.md");
    expect(symlinkRead.ok).toBe(false);
    if (!symlinkRead.ok) {
      expect(symlinkRead.error.message).toMatch(/symbolic link/i);
    }

    const symlinkWrite = await fsAdapter.write("symlink.md", "overwrite");
    expect(symlinkWrite.ok).toBe(false);

    const symlinkDelete = await fsAdapter.delete("symlink.md");
    expect(symlinkDelete.ok).toBe(false);

    const symlinkStat = await fsAdapter.stat("symlink.md");
    expect(symlinkStat.ok).toBe(false);

    expect(isAllowedVaultMarkdownPath("notes/hello.md")).toBe(true);
    expect(isAllowedVaultMarkdownPath(".git/config.md")).toBe(false);
    expect(isAllowedVaultMarkdownPath("notes/a.md.tmp")).toBe(false);
  });

  it("rejects stat on directories and honors AbortSignal", async () => {
    await fsAdapter.write("folder/note.md", "# Note");

    const dirStat = await fsAdapter.stat("folder.md");
    expect(dirStat.ok).toBe(false);

    const controller = new AbortController();
    controller.abort();

    const results = await Promise.all([
      fsAdapter.read("folder/note.md", controller.signal),
      fsAdapter.write("folder/note.md", "x", controller.signal),
      fsAdapter.delete("folder/note.md", controller.signal),
      fsAdapter.move("folder/note.md", "folder/other.md", controller.signal),
      fsAdapter.list(controller.signal),
      fsAdapter.stat("folder/note.md", controller.signal),
    ]);

    for (const res of results) {
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error._tag).toBe("FsError");
        expect(res.error.message).toBe("Operation aborted");
      }
    }
  });

  it("validates selfWriteWindowMs constructor option", () => {
    expect(() => new NodeFileSystemAdapter({ vaultRoot: rootDir, selfWriteWindowMs: -1 })).toThrow(
      RangeError,
    );
    expect(
      () => new NodeFileSystemAdapter({ vaultRoot: rootDir, selfWriteWindowMs: Number.NaN }),
    ).toThrow(RangeError);
  });

  it("returns FsError when listing a missing vault root", async () => {
    const missingAdapter = new NodeFileSystemAdapter({
      vaultRoot: path.join(rootDir, "does-not-exist"),
    });
    const listRes = await missingAdapter.list();
    expect(listRes.ok).toBe(false);
  });
});
