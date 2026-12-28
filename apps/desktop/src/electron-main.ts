import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { app, BrowserWindow, dialog, ipcMain } from "electron";

import {
  broadcastVaultChanges,
  createDesktopSession,
  createMainWindowOptions,
  registerDesktopIpcHandlers,
  type DesktopSession,
} from "./main.ts";

const LAST_VAULT_FILENAME = "last-vault.json";

let activeSession: DesktopSession | null = null;
let mainWindow: BrowserWindow | null = null;

const getLastVaultConfigPath = (): string =>
  path.join(app.getPath("userData"), LAST_VAULT_FILENAME);

const readLastVaultPath = async (): Promise<string | null> => {
  try {
    const raw = await readFile(getLastVaultConfigPath(), "utf8");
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

const writeLastVaultPath = async (vaultRoot: string): Promise<void> => {
  await writeFile(getLastVaultConfigPath(), JSON.stringify({ vaultRoot }), "utf8");
};

const stopActiveSession = (): void => {
  activeSession?.stop();
  activeSession = null;
};

const openVaultSession = async (vaultRoot: string): Promise<void> => {
  stopActiveSession();
  const session = createDesktopSession({
    vaultRoot,
    userDataDir: app.getPath("userData"),
    onChanges: (events) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        broadcastVaultChanges(mainWindow.webContents, events);
      }
    },
  });
  activeSession = session;
  await session.start();
  await writeLastVaultPath(session.vaultRoot);
};

const createWindow = async (): Promise<void> => {
  const preloadPath = path.join(__dirname, "preload.cjs");
  const baseOptions = createMainWindowOptions(preloadPath);
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 520,
    title: "razorbill",
    ...baseOptions,
  });
  mainWindow = window;

  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  const devUrl = process.env.RAZORBILL_DEV_SERVER_URL;
  const query = activeSession ? { vault: activeSession.vaultRoot } : undefined;
  if (devUrl) {
    const url = new URL(devUrl);
    if (query?.vault) {
      url.searchParams.set("vault", query.vault);
    }
    await window.loadURL(url.toString());
  } else {
    const htmlPath = path.join(__dirname, "../dist/index.html");
    await window.loadFile(htmlPath, query ? { query } : undefined);
  }
};

const bootstrap = async (): Promise<void> => {
  await app.whenReady();

  registerDesktopIpcHandlers(
    ipcMain,
    {
      showOpenDialog: (options) =>
        dialog.showOpenDialog({
          properties: [...options.properties],
          ...(options.title !== undefined ? { title: options.title } : {}),
        }),
    },
    {
      getFs: () => activeSession?.fs ?? null,
      getMeta: () => activeSession?.meta ?? null,
      onVaultSelected: async (vaultRoot) => {
        await openVaultSession(vaultRoot);
      },
    },
  );

  const previousVault = await readLastVaultPath();
  if (previousVault) {
    try {
      await openVaultSession(previousVault);
    } catch (_error) {
      // Previously selected folder may have been moved or deleted; fall back to onboarding.
      stopActiveSession();
    }
  }

  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
};

app.on("before-quit", () => {
  stopActiveSession();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

void bootstrap();
