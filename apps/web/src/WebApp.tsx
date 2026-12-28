import { HttpSyncTransport, type SyncError } from "@razorbill/core";
import type { HealthResponse, Result } from "@razorbill/protocol";
import { RazorbillApp, type ConnectionConfig, type VaultStore } from "@razorbill/ui";

export interface WebAppProps {
  readonly store: VaultStore;
}

const copyWikilink = (wikilink: string): void => {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    void navigator.clipboard.writeText(wikilink).catch(() => undefined);
  }
};

export const WebApp = ({ store }: WebAppProps) => {
  const handleConfigureConnection = async (
    config: ConnectionConfig,
  ): Promise<Result<HealthResponse, SyncError>> => {
    const transport = new HttpSyncTransport({
      baseUrl: config.serverUrl,
      token: config.token,
    });
    const health = await transport.health();
    if (!health.ok) {
      return health;
    }
    const authCheck = await transport.getChanges(0, 1);
    if (!authCheck.ok) {
      return authCheck;
    }
    await store.getState().configureSync({
      serverUrl: config.serverUrl,
      deviceId: config.deviceId,
      transport,
    });
    return health;
  };

  return (
    <RazorbillApp
      store={store}
      platform="desktop"
      needsOnboarding={false}
      onConfigureConnection={handleConfigureConnection}
      onCopyWikilink={copyWikilink}
    />
  );
};
