import { contextBridge, ipcRenderer } from "electron";

import { exposeDesktopBridge } from "./preload.ts";

exposeDesktopBridge(contextBridge, ipcRenderer);
