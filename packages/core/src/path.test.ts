import { describe, expect, it } from "vite-plus/test";

import {
  computeSha256Hex,
  getNoteBasename,
  getNoteDirectory,
  normalizeNoteKey,
  stripMarkdownExtension,
  utf8ByteLength,
  validateRelativeNotePath,
} from "./path.ts";

describe("path and hashing helpers", () => {
  it("accepts valid relative POSIX .md paths", () => {
    const valid = [
      "a.md",
      "inbox.md",
      "projects/2026/roadmap.md",
      "notes/cafe-review.md",
      "folder/.hidden.md",
    ];

    for (const candidate of valid) {
      const result = validateRelativeNotePath(candidate, "read");
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value).toBe(candidate);
      }
    }
  });

  it("rejects absolute paths, backslashes, traversal, empty segments, null bytes, and non-.md", () => {
    const invalid = [
      "/abs.md",
      "folder\\note.md",
      "../escape.md",
      "a/../b.md",
      "./relative.md",
      "a/./b.md",
      "a//b.md",
      "notes/file.txt",
      ".md",
      "",
      "bad\0name.md",
    ];

    for (const candidate of invalid) {
      const result = validateRelativeNotePath(candidate, "write");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error._tag).toBe("FsError");
        expect(result.error.operation).toBe("write");
        expect(result.error.path).toBe(candidate);
      }
    }
  });

  it("normalizes note keys, strips extensions, and extracts basename/directory", () => {
    expect(stripMarkdownExtension("Folder/Note.MD")).toBe("Folder/Note");
    expect(normalizeNoteKey("  /Folder/My Note.md  ")).toBe("folder/my note");
    expect(getNoteBasename("projects/alpha/Spec.md")).toBe("Spec");
    expect(getNoteBasename("Spec.md")).toBe("Spec");
    expect(getNoteDirectory("projects/alpha/Spec.md")).toBe("projects/alpha");
    expect(getNoteDirectory("Spec.md")).toBe("");
  });

  it("computes UTF-8 byte lengths accurately for multibyte text", () => {
    expect(utf8ByteLength("hello")).toBe(5);
    expect(utf8ByteLength("# Todo\n")).toBe(7);
    expect(utf8ByteLength("café")).toBe(5);
  });

  it("computes deterministic lowercase SHA-256 hex using Web Crypto", async () => {
    const emptyHash = await computeSha256Hex("");
    expect(emptyHash).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

    const helloHash = await computeSha256Hex("hello");
    expect(helloHash).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  });
});
