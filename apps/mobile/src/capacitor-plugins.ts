import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Keyboard } from "@capacitor/keyboard";
import { Network } from "@capacitor/network";

import {
  createMockCapacitorFilesystem,
  type CapacitorDirectory,
  type CapacitorEncoding,
  type CapacitorFilesystemPlugin,
} from "./capacitor-fs-adapter.ts";
import type { CapacitorKeyboardPlugin } from "./ime-controller.ts";
import type { CapacitorAppPlugin, CapacitorNetworkPlugin } from "./lifecycle-sync.ts";

const NATIVE_DIRECTORY: Readonly<Record<CapacitorDirectory, Directory>> = {
  DATA: Directory.Data,
};

const NATIVE_ENCODING: Readonly<Record<CapacitorEncoding, Encoding>> = {
  utf8: Encoding.UTF8,
};

const createNativeFilesystem = (): CapacitorFilesystemPlugin => ({
  readFile: (options) =>
    Filesystem.readFile({
      path: options.path,
      directory: NATIVE_DIRECTORY[options.directory],
      encoding: NATIVE_ENCODING[options.encoding],
    }),
  writeFile: async (options) => {
    await Filesystem.writeFile({
      path: options.path,
      data: options.data,
      directory: NATIVE_DIRECTORY[options.directory],
      encoding: NATIVE_ENCODING[options.encoding],
      ...(options.recursive !== undefined ? { recursive: options.recursive } : {}),
    });
  },
  deleteFile: (options) =>
    Filesystem.deleteFile({
      path: options.path,
      directory: NATIVE_DIRECTORY[options.directory],
    }),
  rename: (options) =>
    Filesystem.rename({
      from: options.from,
      to: options.to,
      directory: NATIVE_DIRECTORY[options.directory],
      ...(options.toDirectory !== undefined
        ? { toDirectory: NATIVE_DIRECTORY[options.toDirectory] }
        : {}),
    }),
  readdir: (options) =>
    Filesystem.readdir({
      path: options.path,
      directory: NATIVE_DIRECTORY[options.directory],
    }),
  stat: (options) =>
    Filesystem.stat({
      path: options.path,
      directory: NATIVE_DIRECTORY[options.directory],
    }),
  mkdir: (options) =>
    Filesystem.mkdir({
      path: options.path,
      directory: NATIVE_DIRECTORY[options.directory],
      ...(options.recursive !== undefined ? { recursive: options.recursive } : {}),
    }),
});

export interface MobilePlatformPlugins {
  readonly isNative: boolean;
  readonly filesystem: CapacitorFilesystemPlugin;
  readonly keyboardPlugin?: CapacitorKeyboardPlugin | undefined;
  readonly appPlugin?: CapacitorAppPlugin | undefined;
  readonly networkPlugin?: CapacitorNetworkPlugin | undefined;
  readonly seedPreviewVault?: (() => Promise<void>) | undefined;
}

const PREVIEW_WELCOME_CONTENT = [
  "# Welcome to razorbill Mobile",
  "",
  "You are running the **browser preview** with an in-memory sandbox.",
  "On Android, notes live inside the private Capacitor sandbox.",
  "",
  "- Tap the floating bar below to switch tabs or toggle mode",
  "- Try [[Ideas]] and #mobile",
  "",
].join("\n");

const PREVIEW_IDEAS_CONTENT = "# Ideas\n\nLinked from [[Welcome]].\n\n#ideas #mobile\n";

export const createMobilePlatformPlugins = (): MobilePlatformPlugins => {
  if (Capacitor.isNativePlatform()) {
    return {
      isNative: true,
      filesystem: createNativeFilesystem(),
      keyboardPlugin: Keyboard,
      appPlugin: App,
      networkPlugin: Network,
    };
  }

  const mockFs = createMockCapacitorFilesystem();
  const seedPreviewVault = async (): Promise<void> => {
    await mockFs.writeFile({
      path: "vault/Welcome.md",
      data: PREVIEW_WELCOME_CONTENT,
      directory: "DATA",
      encoding: "utf8",
      recursive: true,
    });
    await mockFs.writeFile({
      path: "vault/Ideas.md",
      data: PREVIEW_IDEAS_CONTENT,
      directory: "DATA",
      encoding: "utf8",
      recursive: true,
    });
  };

  return {
    isNative: false,
    filesystem: mockFs,
    seedPreviewVault,
  };
};
