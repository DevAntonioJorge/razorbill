import { describe, expect, it } from "vite-plus/test";

import { createMobilePlatformPlugins } from "./capacitor-plugins.ts";

describe("createMobilePlatformPlugins", () => {
  it("uses an in-memory mock filesystem and seeds preview notes outside native platforms", async () => {
    const plugins = createMobilePlatformPlugins();
    expect(plugins.isNative).toBe(false);
    expect(plugins.seedPreviewVault).toBeDefined();

    await plugins.seedPreviewVault?.();
    const listed = await plugins.filesystem.readdir({
      path: "vault",
      directory: "DATA",
    });
    const names = listed.files.map((file) => file.name).sort();
    expect(names).toEqual(["Ideas.md", "Welcome.md"]);

    const welcome = await plugins.filesystem.readFile({
      path: "vault/Welcome.md",
      directory: "DATA",
      encoding: "utf8",
    });
    expect(typeof welcome.data).toBe("string");
  });
});
