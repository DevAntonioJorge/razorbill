import {
  HttpSyncTransport,
  authenticateSyncAccount,
  type Clock,
  type SyncError,
  type SyncTransport,
} from "@razorbill/core";
import type { MarkdownEditorHandle } from "@razorbill/editor";
import type { HealthResponse, Result } from "@razorbill/protocol";
import {
  createVaultStore,
  RazorbillApp,
  type ConnectionConfig,
  type EditorViewMode,
  type VaultStore,
} from "@razorbill/ui";
import { Component, createRef } from "react";

import {
  CapacitorFileSystemAdapter,
  type CapacitorFilesystemPlugin,
} from "./capacitor-fs-adapter.ts";
import {
  ImeController,
  type CapacitorKeyboardPlugin,
  type ImeState,
  type ImeViewportWindow,
} from "./ime-controller.ts";
import {
  MobileLifecycleSync,
  type CapacitorAppPlugin,
  type CapacitorNetworkPlugin,
} from "./lifecycle-sync.ts";
import { MobileKeyboardBar } from "./MobileKeyboardBar.tsx";
import { SandboxMetaStore } from "./sandbox-meta-store.ts";

export interface MobileAppProps {
  readonly store: VaultStore;
  readonly imeController?: ImeController | undefined;
  readonly lifecycleSync?: MobileLifecycleSync | undefined;
  readonly keyboardPlugin?: CapacitorKeyboardPlugin | undefined;
  readonly appPlugin?: CapacitorAppPlugin | undefined;
  readonly networkPlugin?: CapacitorNetworkPlugin | undefined;
  readonly targetWindow?: (Window & ImeViewportWindow) | undefined;
  readonly targetDocument?: Document | undefined;
  readonly editorHandle?: MarkdownEditorHandle | null | undefined;
  readonly needsOnboarding?: boolean | undefined;
  readonly onConfigureConnection?:
    | ((config: ConnectionConfig) => Promise<Result<HealthResponse, SyncError>>)
    | undefined;
  readonly onCopyWikilink?: ((wikilink: string) => void) | undefined;
  readonly className?: string | undefined;
}

interface MobileAppState {
  readonly ime: ImeState;
  readonly editorMode: EditorViewMode;
  readonly activeNoteId: string | null;
}

export interface MobileAppRuntimeOptions {
  readonly filesystem: CapacitorFilesystemPlugin;
  readonly clock?: Clock | undefined;
  readonly transport?: SyncTransport | null | undefined;
  readonly keyboardPlugin?: CapacitorKeyboardPlugin | undefined;
  readonly appPlugin?: CapacitorAppPlugin | undefined;
  readonly networkPlugin?: CapacitorNetworkPlugin | undefined;
  readonly targetWindow?: (Window & ImeViewportWindow) | undefined;
  readonly targetDocument?: Document | undefined;
  readonly createTransport?: ((config: ConnectionConfig) => SyncTransport) | undefined;
  readonly onSyncError?: ((error: unknown) => void) | undefined;
}

export interface MobileAppRuntime {
  readonly fs: CapacitorFileSystemAdapter;
  readonly meta: SandboxMetaStore;
  readonly store: VaultStore;
  readonly imeController: ImeController;
  readonly lifecycleSync: MobileLifecycleSync;
  readonly configureConnection: (
    config: ConnectionConfig,
  ) => Promise<Result<HealthResponse, SyncError>>;
  readonly dispose: () => void;
}

const defaultClock: Clock = {
  nowMs: () => Date.now(),
};

const defaultCreateTransport = (config: ConnectionConfig): SyncTransport =>
  new HttpSyncTransport({
    baseUrl: config.serverUrl,
    token: config.token ?? "",
  });

const verifyAndConfigureConnection = async (
  store: VaultStore,
  transport: SyncTransport,
  config: ConnectionConfig,
): Promise<Result<HealthResponse, SyncError>> => {
  const healthResult = await transport.health();
  if (!healthResult.ok) {
    return healthResult;
  }

  if (config.authMode === "token") {
    const authCheck = await transport.getChanges(0, 1);
    if (!authCheck.ok) {
      return authCheck;
    }
  }

  await store.getState().configureSync({
    serverUrl: config.serverUrl,
    deviceId: config.deviceId,
    transport,
  });
  return healthResult;
};

const resolveAuthAndConfigure = async (
  store: VaultStore,
  config: ConnectionConfig,
  buildTransport: (resolved: ConnectionConfig) => SyncTransport,
): Promise<Result<HealthResponse, SyncError>> => {
  let resolvedConfig = config;
  if (config.authMode === "login" || config.authMode === "register") {
    const authResult = await authenticateSyncAccount({
      baseUrl: config.serverUrl,
      mode: config.authMode,
      email: config.email ?? "",
      password: config.password ?? "",
      deviceLabel: config.deviceId,
    });
    if (!authResult.ok) {
      return authResult;
    }
    resolvedConfig = {
      ...config,
      token: authResult.value.token,
      deviceId: authResult.value.deviceId,
    };
  }
  const transport = buildTransport(resolvedConfig);
  return verifyAndConfigureConnection(store, transport, resolvedConfig);
};

const formatFallbackSnippet = (snippet: string): string => {
  switch (snippet) {
    case "[[ ]]":
      return "[[]]";
    case "#":
      return "# ";
    case "**":
      return "****";
    case "- [ ]":
      return "- [ ] ";
    case "</>":
      return "``";
    default:
      return snippet;
  }
};

export const createMobileAppRuntime = (options: MobileAppRuntimeOptions): MobileAppRuntime => {
  const fs = new CapacitorFileSystemAdapter(options.filesystem);
  const meta = new SandboxMetaStore(options.filesystem);
  const clock = options.clock ?? defaultClock;
  const buildTransport = options.createTransport ?? defaultCreateTransport;

  const store = createVaultStore({
    fs,
    meta,
    clock,
    transport: options.transport ?? null,
  });

  const imeController = new ImeController({
    targetWindow: options.targetWindow,
    keyboardPlugin: options.keyboardPlugin,
  });

  const lifecycleSync = new MobileLifecycleSync({
    onSync: async () => {
      await store.getState().syncNow();
    },
    onError: options.onSyncError,
    appPlugin: options.appPlugin,
    networkPlugin: options.networkPlugin,
    targetWindow: options.targetWindow,
    targetDocument: options.targetDocument,
  });

  const configureConnection = (
    config: ConnectionConfig,
  ): Promise<Result<HealthResponse, SyncError>> =>
    resolveAuthAndConfigure(store, config, buildTransport);

  return {
    fs,
    meta,
    store,
    imeController,
    lifecycleSync,
    configureConnection,
    dispose: () => {
      imeController.dispose();
      lifecycleSync.dispose();
    },
  };
};

// Uses a React class component so IME/lifecycle subscriptions attach in standard commit-phase
// methods without violating `razorbill/no-unreasoned-state-sync` or adding suppression comments.
export class MobileApp extends Component<MobileAppProps, MobileAppState> {
  readonly #editorRef = createRef<MarkdownEditorHandle | null>();
  #imeController: ImeController | null = null;
  #ownsImeController = false;
  #lifecycleSync: MobileLifecycleSync | null = null;
  #ownsLifecycleSync = false;
  #unsubscribeIme: (() => void) | null = null;
  #unsubscribeStore: (() => void) | null = null;
  #lastIme: ImeState;

  constructor(props: MobileAppProps) {
    super(props);
    const initialIme = props.imeController?.getState() ?? { imeOpen: false, keyboardHeight: 0 };
    const storeState = props.store.getState();
    this.#lastIme = initialIme;
    this.state = {
      ime: initialIme,
      editorMode: storeState.editorMode,
      activeNoteId: storeState.activeNoteId,
    };
  }

  override componentDidMount(): void {
    this.attachImeController(this.props.imeController, false);
    this.attachLifecycleSync(this.props.lifecycleSync);

    this.#unsubscribeStore = this.props.store.subscribe((nextState) => {
      if (
        nextState.editorMode !== this.state.editorMode ||
        nextState.activeNoteId !== this.state.activeNoteId
      ) {
        this.setState({
          editorMode: nextState.editorMode,
          activeNoteId: nextState.activeNoteId,
        });
      }
    });
  }

  override componentDidUpdate(prevProps: MobileAppProps): void {
    if (this.props.imeController !== prevProps.imeController) {
      this.detachImeController();
      this.attachImeController(this.props.imeController, true);
    }

    if (this.props.lifecycleSync !== prevProps.lifecycleSync) {
      this.detachLifecycleSync();
      this.attachLifecycleSync(this.props.lifecycleSync);
    }
  }

  override componentWillUnmount(): void {
    this.detachImeController();
    this.detachLifecycleSync();
    this.#unsubscribeStore?.();
    this.#unsubscribeStore = null;
  }

  private getActiveEditorHandle(): MarkdownEditorHandle | null {
    return this.props.editorHandle ?? this.#editorRef.current;
  }

  private handleImeChange(ime: ImeState): void {
    const prevIme = this.#lastIme;
    this.#lastIme = ime;
    const shouldScroll =
      (!prevIme.imeOpen && ime.imeOpen) ||
      (ime.imeOpen && ime.keyboardHeight > prevIme.keyboardHeight);

    this.setState({ ime }, () => {
      if (shouldScroll) {
        this.getActiveEditorHandle()?.scrollCursorIntoView();
      }
    });
  }

  private attachImeController(
    controller: ImeController | undefined,
    syncInitialState: boolean,
  ): void {
    const imeController =
      controller ??
      new ImeController({
        targetWindow: this.props.targetWindow,
        keyboardPlugin: this.props.keyboardPlugin,
      });
    this.#imeController = imeController;
    this.#ownsImeController = controller === undefined;
    this.#unsubscribeIme = imeController.subscribe((ime) => {
      this.handleImeChange(ime);
    });
    imeController.start();
    if (syncInitialState) {
      const nextIme = imeController.getState();
      if (
        nextIme.imeOpen !== this.#lastIme.imeOpen ||
        nextIme.keyboardHeight !== this.#lastIme.keyboardHeight
      ) {
        this.handleImeChange(nextIme);
      }
    }
  }

  private detachImeController(): void {
    this.#unsubscribeIme?.();
    this.#unsubscribeIme = null;
    if (this.#ownsImeController) {
      this.#imeController?.dispose();
    }
    this.#imeController = null;
    this.#ownsImeController = false;
  }

  private attachLifecycleSync(lifecycleSyncProp: MobileLifecycleSync | undefined): void {
    const lifecycleSync =
      lifecycleSyncProp ??
      new MobileLifecycleSync({
        onSync: async () => {
          await this.props.store.getState().syncNow();
        },
        appPlugin: this.props.appPlugin,
        networkPlugin: this.props.networkPlugin,
        targetWindow: this.props.targetWindow,
        targetDocument: this.props.targetDocument,
      });
    this.#lifecycleSync = lifecycleSync;
    this.#ownsLifecycleSync = lifecycleSyncProp === undefined;
    lifecycleSync.start();
  }

  private detachLifecycleSync(): void {
    if (this.#ownsLifecycleSync) {
      this.#lifecycleSync?.dispose();
    }
    this.#lifecycleSync = null;
    this.#ownsLifecycleSync = false;
  }

  private readonly handleConfigureConnection = (
    config: ConnectionConfig,
  ): Promise<Result<HealthResponse, SyncError>> => {
    if (this.props.onConfigureConnection !== undefined) {
      return this.props.onConfigureConnection(config);
    }

    return resolveAuthAndConfigure(this.props.store, config, defaultCreateTransport);
  };

  private readonly handleToggleMode = (): void => {
    const current = this.props.store.getState().editorMode;
    this.props.store.getState().setEditorMode(current === "live" ? "source" : "live");
  };

  private readonly handleInsertFallbackSnippet = (snippet: string): void => {
    if (this.getActiveEditorHandle() !== null) {
      return;
    }
    const state = this.props.store.getState();
    if (state.activeNoteId === null) {
      return;
    }
    const insertion = formatFallbackSnippet(snippet);
    const separator =
      state.activeNoteContent.length === 0 || state.activeNoteContent.endsWith("\n") ? "" : " ";
    void state.updateNoteContent(
      state.activeNoteId,
      `${state.activeNoteContent}${separator}${insertion}`,
    );
  };

  override render() {
    const { ime, editorMode } = this.state;
    const editorHandle = this.props.editorHandle ?? this.#editorRef.current ?? undefined;

    const keyboardBar = ime.imeOpen ? (
      <MobileKeyboardBar
        mode={editorMode}
        keyboardHeight={ime.keyboardHeight}
        visible={ime.imeOpen}
        editorHandle={editorHandle}
        onInsertSnippet={this.handleInsertFallbackSnippet}
        onToggleMode={this.handleToggleMode}
      />
    ) : null;

    return (
      <RazorbillApp
        store={this.props.store}
        platform="mobile"
        editorRef={this.#editorRef}
        needsOnboarding={this.props.needsOnboarding}
        imeOpen={ime.imeOpen}
        mobileKeyboardBarSlot={keyboardBar}
        onConfigureConnection={this.handleConfigureConnection}
        onCopyWikilink={this.props.onCopyWikilink}
        className={this.props.className}
      />
    );
  }
}
