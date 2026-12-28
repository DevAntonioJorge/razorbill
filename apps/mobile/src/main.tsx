import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { createMobilePlatformPlugins } from "./capacitor-plugins.ts";
import { createMobileAppRuntime, MobileApp } from "./MobileApp.tsx";
import "./styles.css";

const copyWikilink = (wikilink: string): void => {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    void navigator.clipboard.writeText(wikilink).catch(() => undefined);
  }
};

const startMobileApp = async (): Promise<void> => {
  const plugins = createMobilePlatformPlugins();
  const runtime = createMobileAppRuntime({
    filesystem: plugins.filesystem,
    keyboardPlugin: plugins.keyboardPlugin,
    appPlugin: plugins.appPlugin,
    networkPlugin: plugins.networkPlugin,
  });

  if (plugins.seedPreviewVault) {
    await plugins.seedPreviewVault();
  }
  await runtime.store.getState().loadVault();

  const container = document.getElementById("root");
  if (!container) {
    throw new Error("Missing #root mount element");
  }

  createRoot(container).render(
    <StrictMode>
      <MobileApp
        store={runtime.store}
        imeController={runtime.imeController}
        lifecycleSync={runtime.lifecycleSync}
        keyboardPlugin={plugins.keyboardPlugin}
        appPlugin={plugins.appPlugin}
        networkPlugin={plugins.networkPlugin}
        needsOnboarding={plugins.isNative ? undefined : false}
        onConfigureConnection={runtime.configureConnection}
        onCopyWikilink={copyWikilink}
      />
    </StrictMode>,
  );
};

startMobileApp().catch((error: unknown) => {
  console.error("Failed to initialize razorbill mobile:", error);
});
