import { z } from "zod";

export const PayloadEncodingSchema = z.enum(["plain", "e2e-v1"]);
export type PayloadEncoding = z.infer<typeof PayloadEncodingSchema>;

export const NoteIdSchema = z.string().min(1).max(128);
export type NoteId = z.infer<typeof NoteIdSchema>;

export const RelativeNotePathSchema = z
  .string()
  .min(4)
  .refine((value) => !value.startsWith("/"), "Note path must be relative")
  .refine((value) => !value.includes("\\"), "Note path must use POSIX '/' separators")
  .refine((value) => !value.split("/").includes(".."), "Note path must not contain '..'")
  .refine((value) => value.endsWith(".md"), "Note path must end with '.md'");
export type RelativeNotePath = z.infer<typeof RelativeNotePathSchema>;

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  runtime: z.string().min(1),
  journalMode: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const AuthRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  deviceLabel: z.string().trim().min(1).max(64).optional(),
});
export type AuthRequest = z.infer<typeof AuthRequestSchema>;

export const AuthResponseSchema = z.object({
  userId: z.string().min(1),
  email: z.string().email(),
  deviceId: z.string().min(1),
  token: z.string().min(1),
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const PutNoteRequestSchema = z.object({
  path: RelativeNotePathSchema,
  baseRev: z.number().int().nonnegative(),
  encoding: PayloadEncodingSchema,
  content: z.string(),
  contentHash: z.string().min(1).optional(),
});
export type PutNoteRequest = z.infer<typeof PutNoteRequestSchema>;

export const PutNoteResponseSchema = z.object({
  noteId: NoteIdSchema,
  rev: z.number().int().positive(),
  contentHash: z.string().min(1),
  encoding: PayloadEncodingSchema,
});
export type PutNoteResponse = z.infer<typeof PutNoteResponseSchema>;

export const DeleteNoteResponseSchema = z.object({
  noteId: NoteIdSchema,
  rev: z.number().int().positive(),
  tombstone: z.literal(true),
});
export type DeleteNoteResponse = z.infer<typeof DeleteNoteResponseSchema>;

export const ChangeEntrySchema = z.object({
  noteId: NoteIdSchema,
  rev: z.number().int().positive(),
  path: RelativeNotePathSchema,
  deleted: z.boolean(),
  encoding: PayloadEncodingSchema,
  content: z.string().nullable(),
  contentHash: z.string().nullable(),
  updatedAt: z.number().int().nonnegative(),
});
export type ChangeEntry = z.infer<typeof ChangeEntrySchema>;

export const ChangesResponseSchema = z.object({
  cursor: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  changes: z.array(ChangeEntrySchema),
});
export type ChangesResponse = z.infer<typeof ChangesResponseSchema>;

export const ConflictResponseSchema = z.object({
  conflict: z.literal(true),
  currentRev: z.number().int().nonnegative(),
  deleted: z.boolean(),
  note: ChangeEntrySchema.optional(),
});
export type ConflictResponse = z.infer<typeof ConflictResponseSchema>;

export const DeviceStateSchema = z.object({
  serverUrl: z.string(),
  deviceId: z.string().min(1),
  lastCursor: z.number().int().nonnegative(),
});

export const NoteMetaSchema = z.object({
  noteId: NoteIdSchema,
  path: RelativeNotePathSchema,
  lastSyncedPath: RelativeNotePathSchema.optional(),
  lastSyncedRev: z.number().int().nonnegative(),
  lastSyncedHash: z.string().min(1).nullable(),
  lastLocalHash: z.string().min(1).nullable(),
  deleted: z.boolean(),
  baseSnapshot: z.string().nullable(),
  conflictBaseSnapshot: z.string().nullable().optional(),
});
