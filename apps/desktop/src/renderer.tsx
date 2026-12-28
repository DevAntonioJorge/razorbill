import { createVaultStore } from "@razorbill/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { DesktopApp } from "./DesktopApp.tsx";
import { IpcFileSystemAdapter, IpcMetaStore } from "./ipc-adapters.ts";
import type { DesktopBridge } from "./ipc-contract.ts";
import { DESKTOP_BRIDGE_GLOBAL_KEY } from "./preload.ts";
import "./styles.css";

declare global {
  interface Window {
    readonly [DESKTOP_BRIDGE_GLOBAL_KEY]?: DesktopBridge;
  }
}

const bridge = window[DESKTOP_BRIDGE_GLOBAL_KEY];
if (!bridge) {
  throw new Error(
    `Missing window.${DESKTOP_BRIDGE_GLOBAL_KEY} preload bridge. Run this app inside Electron.`,
  );
}

const initialVaultPath = new URLSearchParams(window.location.search).get("vault");
const store = createVaultStore({
  fs: new IpcFileSystemAdapter(bridge),
  meta: new IpcMetaStore(bridge),
  clock: { nowMs: () => Date.now() },
});

if (initialVaultPath) {
  void store.getState().loadVault();
}

const copyWikilink = (wikilink: string): void => {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    void navigator.clipboard.writeText(wikilink).catch(() => undefined);
  }
};

const container = document.getElementById("root");
if (!container) {
  throw new Error("Missing #root mount element");
}

createRoot(container).render(
  <StrictMode>
    <DesktopApp
      store={store}
      bridge={bridge}
      initialVaultPath={initialVaultPath}
      onCopyWikilink={copyWikilink}
    />
  </StrictMode>,
);
