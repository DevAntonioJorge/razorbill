import { createVaultStore } from "@razorbill/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import {
  BrowserFileSystemAdapter,
  BrowserMetaStore,
  DEFAULT_WELCOME_NOTES,
} from "./browser-storage.ts";
import { WebApp } from "./WebApp.tsx";
import "./styles.css";

const fs = new BrowserFileSystemAdapter({
  seedIfEmpty: DEFAULT_WELCOME_NOTES,
});
const meta = new BrowserMetaStore();
const store = createVaultStore({
  fs,
  meta,
  clock: { nowMs: () => Date.now() },
});

void store.getState().loadVault();

const container = document.getElementById("root");
if (!container) {
  throw new Error("Missing #root mount element");
}

createRoot(container).render(
  <StrictMode>
    <WebApp store={store} />
  </StrictMode>,
);
