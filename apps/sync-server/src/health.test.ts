import { describe, expect, it } from "bun:test";
import { HealthResponseSchema } from "@razorbill/protocol";

import { handleHealth } from "./health.ts";

describe("handleHealth", () => {
  it("returns a valid HealthResponse payload", async () => {
    const response = handleHealth("wal");
    expect(response.status).toBe(200);

    const parsed = HealthResponseSchema.safeParse(await response.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.journalMode).toBe("wal");
    }
  });
});
