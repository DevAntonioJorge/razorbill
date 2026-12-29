import { HttpSyncTransport, authenticateSyncAccount, type SyncError } from "@razorbill/core";
import type { HealthResponse, Result } from "@razorbill/protocol";
import { RazorbillApp, type ConnectionConfig, type VaultStore } from "@razorbill/ui";

export interface WebAppProps {
  readonly store: VaultStore;
  readonly fetchFn?: typeof globalThis.fetch | undefined;
}

const copyWikilink = (wikilink: string): void => {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    void navigator.clipboard.writeText(wikilink).catch(() => undefined);
  }
};

export const WebApp = ({ store, fetchFn }: WebAppProps) => {
  const handleConfigureConnection = async (
    config: ConnectionConfig,
  ): Promise<Result<HealthResponse, SyncError>> => {
    let token = config.token ?? "";
    let resolvedDeviceId = config.deviceId;

    if (config.authMode === "login" || config.authMode === "register") {
      const authResult = await authenticateSyncAccount({
        baseUrl: config.serverUrl,
        mode: config.authMode,
        email: config.email ?? "",
        password: config.password ?? "",
        deviceLabel: config.deviceId,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      });
      if (!authResult.ok) {
        return authResult;
      }
      token = authResult.value.token;
      resolvedDeviceId = authResult.value.deviceId;
    }

    const transport = new HttpSyncTransport({
      baseUrl: config.serverUrl,
      token,
      ...(fetchFn ? { fetch: fetchFn } : {}),
    });
    const health = await transport.health();
    if (!health.ok) {
      return health;
    }
    if (config.authMode === "token") {
      const authCheck = await transport.getChanges(0, 1);
      if (!authCheck.ok) {
        return authCheck;
      }
    }
    await store.getState().configureSync({
      serverUrl: config.serverUrl,
      deviceId: resolvedDeviceId,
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
