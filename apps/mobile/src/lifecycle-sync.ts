import type { CapacitorPluginListenerHandle } from "./ime-controller.ts";

export interface CapacitorAppState {
  readonly isActive: boolean;
}

export interface CapacitorAppPlugin {
  addListener(
    eventName: "appStateChange",
    listener: (state: CapacitorAppState) => void,
  ): Promise<CapacitorPluginListenerHandle>;
}

export interface CapacitorNetworkStatus {
  readonly connected: boolean;
  readonly connectionType?: string | undefined;
}

export interface CapacitorNetworkPlugin {
  addListener(
    eventName: "networkStatusChange",
    listener: (status: CapacitorNetworkStatus) => void,
  ): Promise<CapacitorPluginListenerHandle>;
}

export interface MobileLifecycleSyncOptions {
  readonly onSync: () => Promise<void>;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly appPlugin?: CapacitorAppPlugin | undefined;
  readonly networkPlugin?: CapacitorNetworkPlugin | undefined;
  readonly targetWindow?: Window | undefined;
  readonly targetDocument?: Document | undefined;
}

export class MobileLifecycleSync {
  readonly #onSync: () => Promise<void>;
  readonly #onError: ((error: unknown) => void) | undefined;
  readonly #appPlugin: CapacitorAppPlugin | undefined;
  readonly #networkPlugin: CapacitorNetworkPlugin | undefined;
  readonly #targetWindow: Window | undefined;
  readonly #targetDocument: Document | undefined;
  readonly #cleanupTasks: Array<() => void> = [];
  #inFlight: Promise<void> | null = null;
  #started = false;
  #disposed = false;

  constructor(options: MobileLifecycleSyncOptions) {
    this.#onSync = options.onSync;
    this.#onError = options.onError;
    this.#appPlugin = options.appPlugin;
    this.#networkPlugin = options.networkPlugin;
    this.#targetWindow =
      options.targetWindow ?? (typeof window !== "undefined" ? window : undefined);
    this.#targetDocument =
      options.targetDocument ?? (typeof document !== "undefined" ? document : undefined);
  }

  isSyncing(): boolean {
    return this.#inFlight !== null;
  }

  triggerSync(): Promise<void> {
    if (this.#disposed) {
      return Promise.resolve();
    }
    if (this.#inFlight !== null) {
      return this.#inFlight;
    }

    const run = async (): Promise<void> => {
      await this.#onSync();
    };
    const promise = run().finally(() => {
      if (this.#inFlight === promise) {
        this.#inFlight = null;
      }
    });

    this.#inFlight = promise;
    return promise;
  }

  start(): void {
    if (this.#started || this.#disposed) return;
    this.#started = true;

    const triggerFromEvent = (): void => {
      this.triggerSync().catch((error: unknown) => {
        this.#onError?.(error);
      });
    };

    const registerHandle = (promise: Promise<CapacitorPluginListenerHandle>): void => {
      promise
        .then((handle) => {
          if (this.#disposed) {
            void handle.remove();
            return;
          }
          this.#cleanupTasks.push(() => {
            void handle.remove();
          });
        })
        .catch(() => undefined);
    };

    if (this.#appPlugin !== undefined) {
      registerHandle(
        this.#appPlugin.addListener("appStateChange", (state) => {
          if (state.isActive) {
            triggerFromEvent();
          }
        }),
      );
    }

    if (this.#networkPlugin !== undefined) {
      registerHandle(
        this.#networkPlugin.addListener("networkStatusChange", (status) => {
          if (status.connected) {
            triggerFromEvent();
          }
        }),
      );
    }

    const targetDocument = this.#targetDocument;
    if (targetDocument !== undefined) {
      const handleVisibilityChange = (): void => {
        if (targetDocument.visibilityState === "visible") {
          triggerFromEvent();
        }
      };
      targetDocument.addEventListener("visibilitychange", handleVisibilityChange);
      this.#cleanupTasks.push(() => {
        targetDocument.removeEventListener("visibilitychange", handleVisibilityChange);
      });
    }

    const targetWindow = this.#targetWindow;
    if (targetWindow !== undefined) {
      const handleOnline = (): void => {
        triggerFromEvent();
      };
      targetWindow.addEventListener("online", handleOnline);
      this.#cleanupTasks.push(() => {
        targetWindow.removeEventListener("online", handleOnline);
      });
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#started = false;
    while (this.#cleanupTasks.length > 0) {
      const task = this.#cleanupTasks.pop();
      task?.();
    }
  }
}
