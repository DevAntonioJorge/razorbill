import { describe, expect, it } from "vite-plus/test";

import { err, isErr, isOk, ok, PutNoteRequestSchema, RelativeNotePathSchema } from "./index.ts";

describe("RelativeNotePathSchema", () => {
  it("accepts normalized POSIX markdown paths", () => {
    expect(RelativeNotePathSchema.safeParse("daily/2026-12-28.md").success).toBe(true);
    expect(RelativeNotePathSchema.safeParse("inbox.md").success).toBe(true);
  });

  it("rejects traversal, absolute paths, backslashes, and non-markdown files", () => {
    expect(RelativeNotePathSchema.safeParse("../secret.md").success).toBe(false);
    expect(RelativeNotePathSchema.safeParse("/abs/note.md").success).toBe(false);
    expect(RelativeNotePathSchema.safeParse("dir\\note.md").success).toBe(false);
    expect(RelativeNotePathSchema.safeParse("notes/file.txt").success).toBe(false);
  });
});

describe("PutNoteRequestSchema", () => {
  it("validates plain note payloads", () => {
    const parsed = PutNoteRequestSchema.safeParse({
      path: "projects/razorbill.md",
      baseRev: 0,
      encoding: "plain",
      content: "# razorbill\n",
    });
    expect(parsed.success).toBe(true);
  });
});

describe("Result helpers", () => {
  it("narrows ok and err branches", () => {
    const success = ok(42);
    const failure = err({ _tag: "NotFoundError" as const, message: "missing" });

    expect(isOk(success)).toBe(true);
    expect(isErr(failure)).toBe(true);
    if (isOk(success)) {
      expect(success.value).toBe(42);
    }
    if (isErr(failure)) {
      expect(failure.error._tag).toBe("NotFoundError");
    }
  });
});
