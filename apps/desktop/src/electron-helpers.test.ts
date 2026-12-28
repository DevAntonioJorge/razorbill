import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  buildDesktopCsp,
  createVaultSessionManager,
  isAllowedExternalUrl,
  isAllowedNavigationUrl,
  readLastVaultPath,
  resolveDevServerUrl,
  writeLastVaultPath,
  type ManagedVaultSession,
} from "./electron-helpers.ts";

const tempDirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(path.join(tmpdir(), "razorbill-electron-helpers-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("electron-helpers", () => {
  it("restricts dev server URLs to unpackaged loopback http origins", () => {
    expect(resolveDevServerUrl("http://127.0.0.1:5174", true)).toBeNull();
    expect(resolveDevServerUrl("https://evil.example", false)).toBeNull();
    expect(resolveDevServerUrl("http://evil.example:5174", false)).toBeNull();
    expect(resolveDevServerUrl("not a url", false)).toBeNull();
    expect(resolveDevServerUrl(undefined, false)).toBeNull();

    const okLoopback = resolveDevServerUrl("http://127.0.0.1:5174", false);
    expect(okLoopback?.origin).toBe("http://127.0.0.1:5174");
    const okLocalhost = resolveDevServerUrl("http://localhost:5174", false);
    expect(okLocalhost?.origin).toBe("http://localhost:5174");
  });

  it("validates external and navigation URLs and builds CSP headers", () => {
    expect(isAllowedExternalUrl("https://example.com/docs")).toBe(true);
    expect(isAllowedExternalUrl("http://example.com")).toBe(false);
    expect(isAllowedExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedExternalUrl("invalid")).toBe(false);

    const appUrl = "file:///app/dist/index.html";
    expect(isAllowedNavigationUrl("file:///app/dist/index.html#note", appUrl, null)).toBe(true);
    expect(isAllowedNavigationUrl("file:///etc/passwd", appUrl, null)).toBe(false);
    expect(
      isAllowedNavigationUrl("http://127.0.0.1:5174/index.html", appUrl, "http://127.0.0.1:5174"),
    ).toBe(true);
    expect(isAllowedNavigationUrl("https://evil.example", appUrl, "http://127.0.0.1:5174")).toBe(
      false,
    );
    expect(isAllowedNavigationUrl("not-a-url", appUrl, null)).toBe(false);

    expect(buildDesktopCsp(null)).toContain("script-src 'self'");
    expect(buildDesktopCsp(null)).toContain("frame-ancestors 'none'");
    expect(buildDesktopCsp(null, { forMeta: true })).not.toContain("frame-ancestors");
    expect(buildDesktopCsp("http://127.0.0.1:5174")).toContain("ws://127.0.0.1:5174");
  });

  it("reads and atomically persists last vault path including missing parent dirs", async () => {
    const root = await makeTempDir();
    const configPath = path.join(root, "nested", "last-vault.json");

    expect(await readLastVaultPath(configPath)).toBeNull();
    await writeLastVaultPath(configPath, "/tmp/my-vault");
    expect(await readLastVaultPath(configPath)).toBe("/tmp/my-vault");
  });

  it("starts the next session before stopping the active session and preserves it on failure", async () => {
    const root = await makeTempDir();
    const configPath = path.join(root, "last-vault.json");
    const events: string[] = [];

    const makeFakeSession = (vaultRoot: string, failStart = false): ManagedVaultSession => ({
      vaultRoot,
      start: async () => {
        events.push(`start:${vaultRoot}`);
        if (failStart) {
          throw new Error("cannot open");
        }
      },
      stop: () => {
        events.push(`stop:${vaultRoot}`);
      },
    });

    const persistVaultPath = vi.fn(async () => undefined);
    const manager = createVaultSessionManager({
      userDataDir: root,
      configPath,
      onChanges: () => undefined,
      persistVaultPath,
      createSession: ({ vaultRoot }) => makeFakeSession(vaultRoot, vaultRoot === "/bad"),
    });

    await manager.openVault("/good-1");
    expect(manager.getActiveVault()).toBe("/good-1");
    expect(events).toEqual(["start:/good-1"]);

    await expect(manager.openVault("/bad")).rejects.toThrow("cannot open");
    expect(manager.getActiveVault()).toBe("/good-1");
    expect(events).toEqual(["start:/good-1", "start:/bad", "stop:/bad"]);

    await manager.openVault("/good-2");
    expect(manager.getActiveVault()).toBe("/good-2");
    expect(events).toEqual([
      "start:/good-1",
      "start:/bad",
      "stop:/bad",
      "start:/good-2",
      "stop:/good-1",
    ]);

    manager.stop();
    expect(manager.getActiveVault()).toBeNull();
    expect(events.at(-1)).toBe("stop:/good-2");
  });
});
