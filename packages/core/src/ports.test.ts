import { describe, expect, it } from "vite-plus/test";

import type { Clock, CoreError } from "./index.ts";

describe("core ports and errors", () => {
  it("supports injectable Clock and discriminated error tags", () => {
    const fixedClock: Clock = { nowMs: () => 1_700_000_000_000 };
    const error: CoreError = {
      _tag: "FsError",
      path: "inbox.md",
      operation: "read",
      message: "File not found",
    };

    expect(fixedClock.nowMs()).toBe(1_700_000_000_000);
    expect(error._tag).toBe("FsError");
  });
});
