import type { Clock } from "../ports.ts";

export class FakeClock implements Clock {
  #currentMs: number;

  constructor(initialMs = 0) {
    if (!Number.isFinite(initialMs)) {
      throw new RangeError(`Initial clock time must be finite, received ${String(initialMs)}`);
    }
    this.#currentMs = initialMs;
  }

  nowMs(): number {
    return this.#currentMs;
  }

  advance(ms: number): number {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new RangeError(
        `Clock advance duration must be finite and >= 0, received ${String(ms)}`,
      );
    }
    this.#currentMs += ms;
    return this.#currentMs;
  }

  set(ms: number): void {
    if (!Number.isFinite(ms)) {
      throw new RangeError(`Clock time must be finite, received ${String(ms)}`);
    }
    this.#currentMs = ms;
  }
}
