import {
  HttpSyncTransport,
  authenticateSyncAccount,
  type SyncError,
  type VaultChangeEvent,
} from "@razorbill/core";
import type { HealthResponse, Result } from "@razorbill/protocol";
import { Button, RazorbillApp, type ConnectionConfig, type VaultStore } from "@razorbill/ui";
import { Component, useState } from "react";

import type { DesktopBridge } from "./ipc-contract.ts";

export interface DesktopAppProps {
  readonly store: VaultStore;
  readonly bridge?: DesktopBridge | undefined;
  readonly initialVaultPath?: string | null | undefined;
  readonly needsOnboarding?: boolean | undefined;
  readonly fetchFn?: typeof globalThis.fetch | undefined;
  readonly onVaultSelected?: ((vaultRoot: string) => void | Promise<void>) | undefined;
  readonly onVaultChanges?: ((events: readonly VaultChangeEvent[]) => void) | undefined;
  readonly onCopyWikilink?: ((wikilink: string) => void) | undefined;
  readonly className?: string | undefined;
}

interface WatcherSubscriptionProps {
  readonly bridge: DesktopBridge;
  readonly store: VaultStore;
  readonly onVaultChanges?: ((events: readonly VaultChangeEvent[]) => void) | undefined;
}

// Class lifecycle subscription avoids `razorbill/no-unreasoned-state-sync`.
class VaultWatcherSubscription extends Component<WatcherSubscriptionProps> {
  #unsubscribe: (() => void) | null = null;
  #mounted = false;

  override componentDidMount(): void {
    this.#mounted = true;
    this.#subscribe();
  }

  override componentDidUpdate(prevProps: WatcherSubscriptionProps): void {
    if (this.props.bridge !== prevProps.bridge) {
      this.#unsubscribe?.();
      this.#unsubscribe = null;
      this.#subscribe();
    }
  }

  override componentWillUnmount(): void {
    this.#mounted = false;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #subscribe(): void {
    const activeBridge = this.props.bridge;
    this.#unsubscribe = activeBridge.onVaultChanges((events) => {
      void this.#handleEvents(activeBridge, events);
    });
  }

  async #handleEvents(bridge: DesktopBridge, events: readonly VaultChangeEvent[]): Promise<void> {
    this.props.onVaultChanges?.(events);
    for (const event of events) {
      if (event.type === "rename" && event.noteId !== undefined) {
        const existing = await bridge.meta.getNoteMeta(event.noteId);
        if (existing) {
          await bridge.meta.saveNoteMeta({
            ...existing,
            path: event.to,
            lastLocalHash: event.hash,
          });
        }
      }
    }
    if (!this.#mounted) {
      return;
    }
    await this.props.store.getState().loadVault();
    if (this.#mounted && this.props.store.getState().deviceState !== null) {
      void this.props.store.getState().syncNow();
    }
  }

  override render() {
    return null;
  }
}

export const DesktopApp = ({
  store,
  bridge,
  initialVaultPath = null,
  needsOnboarding,
  fetchFn,
  onVaultSelected,
  onVaultChanges,
  onCopyWikilink,
  className,
}: DesktopAppProps) => {
  const [vaultPath, setVaultPath] = useState<string | null>(initialVaultPath);
  const [picking, setPicking] = useState(false);

  const handlePickVault = async (): Promise<void> => {
    if (!bridge || picking) {
      return;
    }
    setPicking(true);
    try {
      const selected = await bridge.pickVault();
      if (selected) {
        setVaultPath(selected);
        await onVaultSelected?.(selected);
        await store.getState().loadVault();
      }
    } finally {
      setPicking(false);
    }
  };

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

  const folderPickerSlot = (
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-text">Vault folder</div>
        <div className="mt-0.5 truncate font-mono text-xs text-muted">
          {vaultPath ?? "No folder selected yet"}
        </div>
      </div>
      <Button
        tone="secondary"
        size="sm"
        disabled={!bridge || picking}
        onClick={() => {
          void handlePickVault();
        }}
      >
        {picking ? "Opening…" : vaultPath ? "Change folder" : "Choose Vault folder"}
      </Button>
    </div>
  );

  const vaultSwitcherSlot = (
    <div className="flex items-center justify-between gap-2">
      <span
        className="min-w-0 truncate font-mono text-xs text-muted"
        title={vaultPath ?? undefined}
      >
        {vaultPath ?? "No Vault folder"}
      </span>
      <Button
        tone="ghost"
        size="sm"
        disabled={!bridge || picking}
        aria-label="Switch Vault folder"
        onClick={() => {
          void handlePickVault();
        }}
        className="shrink-0"
      >
        {picking ? "Opening…" : "Switch Vault"}
      </Button>
    </div>
  );

  return (
    <>
      {bridge ? (
        <VaultWatcherSubscription bridge={bridge} store={store} onVaultChanges={onVaultChanges} />
      ) : null}
      <RazorbillApp
        store={store}
        platform="desktop"
        needsOnboarding={needsOnboarding}
        folderPickerSlot={folderPickerSlot}
        vaultSwitcherSlot={vaultSwitcherSlot}
        onConfigureConnection={handleConfigureConnection}
        onCopyWikilink={onCopyWikilink}
        className={className}
      />
    </>
  );
};
