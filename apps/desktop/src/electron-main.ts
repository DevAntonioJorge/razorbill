import path from "node:path";
import { pathToFileURL } from "node:url";

import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron";

import {
  buildDesktopCsp,
  createVaultSessionManager,
  isAllowedExternalUrl,
  isAllowedNavigationUrl,
  readLastVaultPath,
  resolveDevServerUrl,
} from "./electron-helpers.ts";
import { IPC_CHANNELS } from "./ipc-contract.ts";
import {
  broadcastVaultChanges,
  createDesktopSession,
  createMainWindowOptions,
  registerDesktopIpcHandlers,
} from "./main.ts";

const LAST_VAULT_FILENAME = "last-vault.json";

let mainWindow: BrowserWindow | null = null;

const getAppPaths = () => {
  const appRoot = app.getAppPath();
  return {
    preloadPath: path.join(appRoot, "dist-electron", "preload.cjs"),
    indexHtmlPath: path.join(appRoot, "dist", "index.html"),
    lastVaultConfigPath: path.join(app.getPath("userData"), LAST_VAULT_FILENAME),
  };
};

const sessionManager = createVaultSessionManager({
  userDataDir: "",
  configPath: "",
  createSession: createDesktopSession,
  onChanges: (events) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      broadcastVaultChanges(mainWindow.webContents, events);
    }
  },
});

let activeManager = sessionManager;

const configureSessionSecurity = (devOrigin: string | null): void => {
  const cspHeader = buildDesktopCsp(devOrigin);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [cspHeader],
      },
    });
  });

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
};

const createWindow = async (devUrl: URL | null): Promise<void> => {
  const { preloadPath, indexHtmlPath } = getAppPaths();
  const appIndexUrl = pathToFileURL(indexHtmlPath).toString();
  const devOrigin = devUrl ? devUrl.origin : null;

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

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, appIndexUrl, devOrigin)) {
      event.preventDefault();
    }
  });

  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  if (devUrl) {
    await window.loadURL(devUrl.toString());
  } else {
    await window.loadFile(indexHtmlPath);
  }
};

const bootstrap = async (): Promise<void> => {
  await app.whenReady();

  const { lastVaultConfigPath } = getAppPaths();
  activeManager = createVaultSessionManager({
    userDataDir: app.getPath("userData"),
    configPath: lastVaultConfigPath,
    createSession: createDesktopSession,
    onChanges: (events) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        broadcastVaultChanges(mainWindow.webContents, events);
      }
    },
  });

  const devUrl = resolveDevServerUrl(process.env.RAZORBILL_DEV_SERVER_URL, app.isPackaged);
  configureSessionSecurity(devUrl ? devUrl.origin : null);

  ipcMain.handle(IPC_CHANNELS.sessionGetActiveVault, async () => activeManager.getActiveVault());

  registerDesktopIpcHandlers(
    ipcMain,
    {
      showOpenDialog: (options) => {
        const dialogOptions = {
          properties: [...options.properties],
          ...(options.title !== undefined ? { title: options.title } : {}),
        };
        if (mainWindow && !mainWindow.isDestroyed()) {
          return dialog.showOpenDialog(mainWindow, dialogOptions);
        }
        return dialog.showOpenDialog(dialogOptions);
      },
    },
    {
      getFs: () => activeManager.getActiveSession()?.fs ?? null,
      getMeta: () => activeManager.getActiveSession()?.meta ?? null,
      onVaultSelected: async (vaultRoot) => {
        await activeManager.openVault(vaultRoot);
      },
    },
  );

  const previousVault = await readLastVaultPath(lastVaultConfigPath);
  if (previousVault) {
    try {
      await activeManager.openVault(previousVault);
    } catch (_error) {
      // Previously selected folder may have been moved or deleted; fall back to onboarding.
    }
  }

  await createWindow(devUrl);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow(devUrl);
    }
  });
};

app.on("before-quit", () => {
  activeManager.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

bootstrap().catch((error: unknown) => {
  console.error("Failed to start razorbill desktop:", error);
  app.quit();
});
