import type { NoteId } from "@razorbill/protocol";

import type { DeviceState, MetaStore, NoteMeta } from "../ports.ts";

const cloneDeviceState = (state: DeviceState): DeviceState => ({ ...state });

const cloneNoteMeta = (meta: NoteMeta): NoteMeta => ({ ...meta });

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class InMemoryMetaStore implements MetaStore {
  #deviceState: DeviceState | null = null;
  readonly #notes = new Map<NoteId, NoteMeta>();

  getDeviceState(): Promise<DeviceState | null> {
    return Promise.resolve(this.#deviceState ? cloneDeviceState(this.#deviceState) : null);
  }

  saveDeviceState(state: DeviceState): Promise<void> {
    this.#deviceState = cloneDeviceState(state);
    return Promise.resolve();
  }

  getNoteMeta(noteId: NoteId): Promise<NoteMeta | null> {
    const meta = this.#notes.get(noteId);
    return Promise.resolve(meta ? cloneNoteMeta(meta) : null);
  }

  listNoteMeta(): Promise<readonly NoteMeta[]> {
    const list = Array.from(this.#notes.values())
      .sort((a, b) => compareIds(a.noteId, b.noteId))
      .map(cloneNoteMeta);
    return Promise.resolve(list);
  }

  saveNoteMeta(meta: NoteMeta): Promise<void> {
    this.#notes.set(meta.noteId, cloneNoteMeta(meta));
    return Promise.resolve();
  }

  deleteNoteMeta(noteId: NoteId): Promise<void> {
    this.#notes.delete(noteId);
    return Promise.resolve();
  }
}
