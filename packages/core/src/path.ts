import { RelativeNotePathSchema, err, ok } from "@razorbill/protocol";
import type { RelativeNotePath, Result } from "@razorbill/protocol";

import type { FsError } from "./errors.ts";

const textEncoder = new TextEncoder();

export const utf8ByteLength = (content: string): number => textEncoder.encode(content).byteLength;

export const validateRelativeNotePath = (
  path: string,
  operation: string,
): Result<RelativeNotePath, FsError> => {
  if (path.includes("\0")) {
    return err({
      _tag: "FsError",
      path,
      operation,
      message: "Note path must not contain null bytes",
    });
  }

  const parsed = RelativeNotePathSchema.safeParse(path);
  if (!parsed.success) {
    const reason = parsed.error.issues[0]?.message ?? "Invalid relative note path";
    return err({
      _tag: "FsError",
      path,
      operation,
      message: reason,
    });
  }

  const segments = parsed.data.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    return err({
      _tag: "FsError",
      path,
      operation,
      message: "Note path must not contain empty, '.', or '..' segments",
    });
  }

  return ok(parsed.data);
};

export const stripMarkdownExtension = (pathOrTarget: string): string =>
  pathOrTarget.replace(/\.md$/i, "");

export const normalizeNoteKey = (pathOrTarget: string): string =>
  stripMarkdownExtension(pathOrTarget.trim().replace(/^\/+/, "")).toLowerCase();

export const getNoteBasename = (path: string): string => {
  const withoutExt = stripMarkdownExtension(path.trim().replace(/^\/+/, ""));
  const lastSlash = withoutExt.lastIndexOf("/");
  return lastSlash === -1 ? withoutExt : withoutExt.slice(lastSlash + 1);
};

export const getNoteDirectory = (path: string): string => {
  const normalized = path.trim().replace(/^\/+/, "");
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash === -1 ? "" : normalized.slice(0, lastSlash);
};

const HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, index) =>
  index.toString(16).padStart(2, "0"),
);

export const computeSha256Hex = async (content: string): Promise<string> => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle API is unavailable in this runtime");
  }

  const digest = await subtle.digest("SHA-256", textEncoder.encode(content));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (const byte of bytes) {
    hex += HEX_TABLE[byte] ?? "00";
  }
  return hex;
};
