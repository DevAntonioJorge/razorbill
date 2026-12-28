import { FakeClock, computeSha256Hex } from "@razorbill/core";
import { describe, expect, it } from "vite-plus/test";

import {
  CapacitorFileSystemAdapter,
  SANDBOX_DIRECTORY,
  VAULT_ROOT_DIR,
  createMockCapacitorFilesystem,
  type CapacitorFilesystemPlugin,
} from "./capacitor-fs-adapter.ts";

describe("CapacitorFileSystemAdapter", () => {
  it("stores all notes strictly under vault/ inside Directory.DATA", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const mockFs = createMockCapacitorFilesystem({ clock });
    const adapter = new CapacitorFileSystemAdapter(mockFs);

    const writeRes = await adapter.write("projects/Alpha.md", "# Alpha\n\nOlá mundo!");
    expect(writeRes.ok).toBe(true);

    const rawFiles = mockFs.listAllFiles();
    expect(Object.keys(rawFiles)).toEqual([`${VAULT_ROOT_DIR}/projects/Alpha.md`]);
    expect(rawFiles[`${VAULT_ROOT_DIR}/projects/Alpha.md`]).toBe("# Alpha\n\nOlá mundo!");

    const readRes = await adapter.read("projects/Alpha.md");
    expect(readRes).toEqual({ ok: true, value: "# Alpha\n\nOlá mundo!" });

    const statRes = await adapter.stat("projects/Alpha.md");
    expect(statRes.ok).toBe(true);
    if (statRes.ok) {
      expect(statRes.value).toEqual({
        path: "projects/Alpha.md",
        bytes: new TextEncoder().encode("# Alpha\n\nOlá mundo!").byteLength,
        mtimeMs: 1_700_000_000_000,
      });
    }

    const hash = await adapter.hash("# Alpha\n\nOlá mundo!");
    expect(hash).toBe(await computeSha256Hex("# Alpha\n\nOlá mundo!"));
  });

  it("supports overwrite, move, delete, and recursive sorted .md listing", async () => {
    const clock = new FakeClock(1_700_000_001_000);
    const mockFs = createMockCapacitorFilesystem({ clock });
    const adapter = new CapacitorFileSystemAdapter(mockFs);

    // Empty vault before vault/ exists returns empty list.
    expect(await adapter.list()).toEqual({ ok: true, value: [] });

    await adapter.write("z-note.md", "Z");
    await adapter.write("a/nested/one.md", "One");
    await adapter.write("a/two.md", "Two");

    // Non-.md files inside vault/ are ignored by list().
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/a/ignored.txt`,
      data: "skip me",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });

    // Hidden dotfiles, dot-directories, and .tmp files/directories are skipped.
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/.hidden.md`,
      data: "hidden",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/.trash/deleted.md`,
      data: "trashed",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/a/draft.md.tmp`,
      data: "tmp",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/a/STAGING.TMP`,
      data: "tmp upper",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/cache.tmp/nested.md`,
      data: "tmp dir",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });

    // Files outside vault/ (e.g. meta/) are completely isolated from list().
    await mockFs.writeFile({
      path: "meta/device-state.json",
      data: "{}",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });

    expect(await adapter.list()).toEqual({
      ok: true,
      value: ["a/nested/one.md", "a/two.md", "z-note.md"],
    });

    // Overwriting an existing note succeeds even when parent directory already exists.
    clock.advance(500);
    expect((await adapter.write("a/two.md", "Two updated")).ok).toBe(true);
    expect(await adapter.read("a/two.md")).toEqual({ ok: true, value: "Two updated" });

    // No-op move returns ok without modifying files.
    expect((await adapter.move("a/two.md", "a/two.md")).ok).toBe(true);

    // Move across nested directories creates destination parent dir automatically.
    expect((await adapter.move("a/two.md", "archive/2026/two.md")).ok).toBe(true);
    expect((await adapter.read("a/two.md")).ok).toBe(false);
    expect(await adapter.read("archive/2026/two.md")).toEqual({ ok: true, value: "Two updated" });

    // Delete removes the note from vault/.
    expect((await adapter.delete("z-note.md")).ok).toBe(true);
    expect((await adapter.delete("z-note.md")).ok).toBe(false);
    expect(await adapter.list()).toEqual({
      ok: true,
      value: ["a/nested/one.md", "archive/2026/two.md"],
    });
  });

  it("rejects traversal, absolute paths, backslashes, null bytes, and non-.md paths", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const adapter = new CapacitorFileSystemAdapter(mockFs);
    const badPaths = [
      "../meta/device-state.json",
      "folder/../../secret.md",
      "/etc/passwd.md",
      "folder\\note.md",
      "note.txt",
      "note\0.md",
      "a//b.md",
    ];

    for (const bad of badPaths) {
      expect((await adapter.read(bad)).ok).toBe(false);
      expect((await adapter.write(bad, "x")).ok).toBe(false);
      expect((await adapter.delete(bad)).ok).toBe(false);
      expect((await adapter.stat(bad)).ok).toBe(false);
      expect((await adapter.move(bad, "valid.md")).ok).toBe(false);
      expect((await adapter.move("valid.md", bad)).ok).toBe(false);
    }

    expect(mockFs.listAllFiles()).toEqual({});
  });

  it("respects AbortSignal across all operations", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const adapter = new CapacitorFileSystemAdapter(mockFs);
    const controller = new AbortController();
    controller.abort();

    const ops = [
      await adapter.read("a.md", controller.signal),
      await adapter.write("a.md", "hi", controller.signal),
      await adapter.delete("a.md", controller.signal),
      await adapter.move("a.md", "b.md", controller.signal),
      await adapter.list(controller.signal),
      await adapter.stat("a.md", controller.signal),
    ];

    for (const res of ops) {
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error._tag).toBe("FsError");
        expect(res.error.cause).toMatchObject({ _tag: "AbortedError" });
      }
    }
  });

  it("returns FsError when Capacitor returns non-string data, directory stat, or plugin errors", async () => {
    const mockFs = createMockCapacitorFilesystem();
    await mockFs.mkdir({
      path: `${VAULT_ROOT_DIR}/folder.md`,
      directory: SANDBOX_DIRECTORY,
      recursive: true,
    });

    const adapter = new CapacitorFileSystemAdapter(mockFs);
    const dirStat = await adapter.stat("folder.md");
    expect(dirStat.ok).toBe(false);
    if (!dirStat.ok) {
      expect(dirStat.error.message).toBe("Path is not a file");
    }

    const blobPlugin: CapacitorFilesystemPlugin = {
      ...mockFs,
      readFile: () => Promise.resolve({ data: new Blob(["binary"]) }),
      readdir: () => Promise.reject(new Error("permission denied")),
    };
    const blobAdapter = new CapacitorFileSystemAdapter(blobPlugin);

    const readRes = await blobAdapter.read("binary.md");
    expect(readRes.ok).toBe(false);
    if (!readRes.ok) {
      expect(readRes.error.message).toContain("UTF-8 string");
    }

    const listRes = await blobAdapter.list();
    expect(listRes.ok).toBe(false);
    if (!listRes.ok) {
      expect(listRes.error.message).toBe("permission denied");
    }

    const missingStat = await adapter.stat("missing.md");
    expect(missingStat.ok).toBe(false);
  });

  it("propagates abort triggered during recursive list()", async () => {
    const mockFs = createMockCapacitorFilesystem();
    await mockFs.writeFile({
      path: `${VAULT_ROOT_DIR}/nested/a.md`,
      data: "a",
      directory: SANDBOX_DIRECTORY,
      encoding: "utf8",
      recursive: true,
    });

    const controller = new AbortController();
    const abortingPlugin: CapacitorFilesystemPlugin = {
      ...mockFs,
      readdir: async (options) => {
        const result = await mockFs.readdir(options);
        if (options.path === VAULT_ROOT_DIR) {
          controller.abort();
        }
        return result;
      },
    };
    const adapter = new CapacitorFileSystemAdapter(abortingPlugin);
    const res = await adapter.list(controller.signal);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.cause).toMatchObject({ _tag: "AbortedError" });
    }
  });
});
