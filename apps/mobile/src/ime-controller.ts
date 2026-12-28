export interface CapacitorPluginListenerHandle {
  remove(): Promise<void>;
}

export interface CapacitorKeyboardInfo {
  readonly keyboardHeight: number;
}

export interface CapacitorKeyboardPlugin {
  addListener(
    eventName: "keyboardWillShow" | "keyboardDidShow",
    listener: (info: CapacitorKeyboardInfo) => void,
  ): Promise<CapacitorPluginListenerHandle>;
  addListener(
    eventName: "keyboardWillHide" | "keyboardDidHide",
    listener: () => void,
  ): Promise<CapacitorPluginListenerHandle>;
}

export interface ImeState {
  readonly imeOpen: boolean;
  readonly keyboardHeight: number;
}

export type ImeListener = (state: ImeState) => void;

export interface ImeViewportLike {
  readonly height: number;
  readonly offsetTop: number;
  addEventListener(type: "resize" | "scroll", listener: EventListener): void;
  removeEventListener(type: "resize" | "scroll", listener: EventListener): void;
}

export interface ImeViewportWindow {
  readonly innerHeight: number;
  readonly visualViewport: ImeViewportLike | null;
}

export interface ImeControllerOptions {
  readonly targetWindow?: ImeViewportWindow | undefined;
  readonly keyboardPlugin?: CapacitorKeyboardPlugin | undefined;
  readonly minKeyboardHeight?: number | undefined;
}

const DEFAULT_MIN_KEYBOARD_HEIGHT = 80;

export class ImeController {
  readonly #targetWindow: ImeViewportWindow | undefined;
  readonly #keyboardPlugin: CapacitorKeyboardPlugin | undefined;
  readonly #minKeyboardHeight: number;
  readonly #listeners = new Set<ImeListener>();
  readonly #cleanupTasks: Array<() => void> = [];
  #state: ImeState = { imeOpen: false, keyboardHeight: 0 };
  #nativeKeyboardOpen = false;
  #started = false;
  #disposed = false;

  constructor(options: ImeControllerOptions = {}) {
    this.#targetWindow =
      options.targetWindow ?? (typeof window !== "undefined" ? window : undefined);
    this.#keyboardPlugin = options.keyboardPlugin;
    this.#minKeyboardHeight = options.minKeyboardHeight ?? DEFAULT_MIN_KEYBOARD_HEIGHT;
  }

  getState(): ImeState {
    return this.#state;
  }

  subscribe(listener: ImeListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  start(): void {
    if (this.#started || this.#disposed) return;
    this.#started = true;

    const targetWindow = this.#targetWindow;
    const viewport = targetWindow?.visualViewport ?? null;
    if (targetWindow !== undefined && viewport !== null) {
      const handleViewportChange = (): void => {
        if (this.#disposed) return;
        const rawDiff = targetWindow.innerHeight - (viewport.height + viewport.offsetTop);
        const keyboardHeight = Math.max(0, Math.round(rawDiff));
        if (keyboardHeight >= this.#minKeyboardHeight) {
          this.#updateState({ imeOpen: true, keyboardHeight });
        } else if (!this.#nativeKeyboardOpen) {
          this.#updateState({ imeOpen: false, keyboardHeight: 0 });
        }
      };

      viewport.addEventListener("resize", handleViewportChange);
      viewport.addEventListener("scroll", handleViewportChange);
      this.#cleanupTasks.push(() => {
        viewport.removeEventListener("resize", handleViewportChange);
        viewport.removeEventListener("scroll", handleViewportChange);
      });

      handleViewportChange();
    }

    const keyboardPlugin = this.#keyboardPlugin;
    if (keyboardPlugin !== undefined) {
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

      const handleShow = (info: CapacitorKeyboardInfo): void => {
        if (this.#disposed) return;
        const keyboardHeight = Math.max(0, Math.round(info.keyboardHeight));
        this.#nativeKeyboardOpen = true;
        this.#updateState({ imeOpen: true, keyboardHeight });
      };

      const handleHide = (): void => {
        if (this.#disposed) return;
        this.#nativeKeyboardOpen = false;
        this.#updateState({ imeOpen: false, keyboardHeight: 0 });
      };

      registerHandle(keyboardPlugin.addListener("keyboardWillShow", handleShow));
      registerHandle(keyboardPlugin.addListener("keyboardDidShow", handleShow));
      registerHandle(keyboardPlugin.addListener("keyboardWillHide", handleHide));
      registerHandle(keyboardPlugin.addListener("keyboardDidHide", handleHide));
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
    this.#listeners.clear();
  }

  #updateState(next: ImeState): void {
    if (
      this.#state.imeOpen === next.imeOpen &&
      this.#state.keyboardHeight === next.keyboardHeight
    ) {
      return;
    }
    this.#state = next;
    for (const listener of this.#listeners) {
      listener(next);
    }
  }
}
