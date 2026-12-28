import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import type { VaultChangeEvent } from "@razorbill/core";

export interface ManagedVaultSession {
  readonly vaultRoot: string;
  start(): Promise<void>;
  stop(): void;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

export const resolveDevServerUrl = (
  rawUrl: string | undefined,
  isPackaged: boolean,
): URL | null => {
  if (isPackaged || !rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" || !LOOPBACK_HOSTS.has(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch (_error) {
    return null;
  }
};

export const isAllowedExternalUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:";
  } catch (_error) {
    return false;
  }
};

export const isAllowedNavigationUrl = (
  targetUrl: string,
  appIndexUrl: string,
  devOrigin: string | null,
): boolean => {
  try {
    const target = new URL(targetUrl);
    if (devOrigin !== null && target.origin === devOrigin) {
      return true;
    }
    const appBase = new URL(appIndexUrl);
    return (
      target.protocol === "file:" &&
      appBase.protocol === "file:" &&
      target.pathname === appBase.pathname
    );
  } catch (_error) {
    return false;
  }
};

export const buildDesktopCsp = (
  devOrigin: string | null,
  options?: { readonly forMeta?: boolean | undefined },
): string => {
  const scriptSrc = devOrigin ? "'self' 'unsafe-inline'" : "'self'";
  const devWsOrigin = devOrigin ? ` ${devOrigin.replace(/^http:/, "ws:")}` : "";
  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    `connect-src 'self' http: https:${devWsOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
  ];
  if (!options?.forMeta) {
    directives.push("frame-ancestors 'none'");
  }
  return directives.join("; ");
};

export const readLastVaultPath = async (configPath: string): Promise<string | null> => {
  try {
    const raw = await readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "vaultRoot" in parsed &&
      typeof parsed.vaultRoot === "string" &&
      parsed.vaultRoot.length > 0
    ) {
      return parsed.vaultRoot;
    }
    return null;
  } catch (_error) {
    return null;
  }
};

export const writeLastVaultPath = async (configPath: string, vaultRoot: string): Promise<void> => {
  const dir = path.dirname(configPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(configPath)}.${randomBytes(6).toString("hex")}.tmp`,
  );
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(tmpPath, JSON.stringify({ vaultRoot }), "utf8");
    await rename(tmpPath, configPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};

export interface VaultSessionManagerOptions<TSession extends ManagedVaultSession> {
  readonly userDataDir: string;
  readonly configPath: string;
  readonly onChanges: (events: readonly VaultChangeEvent[]) => void | Promise<void>;
  readonly createSession: (options: {
    readonly vaultRoot: string;
    readonly userDataDir: string;
    readonly onChanges: (events: readonly VaultChangeEvent[]) => void | Promise<void>;
  }) => TSession;
  readonly persistVaultPath?:
    | ((configPath: string, vaultRoot: string) => Promise<void>)
    | undefined;
}

export interface VaultSessionManager<TSession extends ManagedVaultSession> {
  getActiveSession(): TSession | null;
  getActiveVault(): string | null;
  openVault(vaultRoot: string): Promise<TSession>;
  stop(): void;
}

export const createVaultSessionManager = <TSession extends ManagedVaultSession>(
  options: VaultSessionManagerOptions<TSession>,
): VaultSessionManager<TSession> => {
  let activeSession: TSession | null = null;
  const persist = options.persistVaultPath ?? writeLastVaultPath;

  const stop = (): void => {
    activeSession?.stop();
    activeSession = null;
  };

  const openVault = async (vaultRoot: string): Promise<TSession> => {
    const nextSession = options.createSession({
      vaultRoot,
      userDataDir: options.userDataDir,
      onChanges: options.onChanges,
    });
    try {
      await nextSession.start();
      await persist(options.configPath, nextSession.vaultRoot);
    } catch (error) {
      nextSession.stop();
      throw error;
    }

    const previous = activeSession;
    activeSession = nextSession;
    previous?.stop();
    return nextSession;
  };

  return {
    getActiveSession: () => activeSession,
    getActiveVault: () => activeSession?.vaultRoot ?? null,
    openVault,
    stop,
  };
};
