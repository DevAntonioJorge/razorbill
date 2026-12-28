import type { ConflictResponse, TaggedError } from "@razorbill/protocol";

export type NotFoundError = TaggedError<"NotFoundError", { readonly target: string }>;

export type FsError = TaggedError<"FsError", { readonly path: string; readonly operation: string }>;

export type ConflictError = TaggedError<
  "ConflictError",
  { readonly noteId: string; readonly conflict: ConflictResponse }
>;

export type UnauthorizedError = TaggedError<"UnauthorizedError">;

export type NetworkError = TaggedError<"NetworkError", { readonly status?: number }>;

export type AbortedError = TaggedError<"AbortedError">;

export type UnsupportedEncodingError = TaggedError<
  "UnsupportedEncodingError",
  { readonly encoding: string }
>;

export type SyncError =
  | NotFoundError
  | ConflictError
  | UnauthorizedError
  | NetworkError
  | AbortedError
  | UnsupportedEncodingError;

export type CoreError = FsError | SyncError;
