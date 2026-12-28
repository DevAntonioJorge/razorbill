import {
  ChangesResponseSchema,
  ConflictResponseSchema,
  DeleteNoteResponseSchema,
  NoteIdSchema,
  PutNoteRequestSchema,
  PutNoteResponseSchema,
} from "@razorbill/protocol";

import { sha256Hex } from "./crypto.ts";
import type { DeviceRecord, SyncDatabase } from "./db.ts";
import { handleHealth } from "./health.ts";

const NOTES_ROUTE_PREFIX = "/v1/notes/";
const CHANGES_ROUTE = "/v1/changes";
const DEFAULT_CHANGES_LIMIT = 500;
const MIN_CHANGES_LIMIT = 1;
const MAX_CHANGES_LIMIT = 500;
const NONNEGATIVE_INT_PATTERN = /^\d+$/;

const parseBearerToken = (headerValue: string | null): string | null => {
  if (headerValue === null) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return match?.[1] ?? null;
};

const decodeNoteId = (rawSegment: string): string | null => {
  if (rawSegment.length === 0 || rawSegment.includes("/")) {
    return null;
  }
  try {
    return decodeURIComponent(rawSegment);
  } catch (_error) {
    return null;
  }
};

const parseNonNegativeIntParam = (value: string | null): number | null => {
  if (value === null || !NONNEGATIVE_INT_PATTERN.test(value)) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
};

const readJsonBody = async (
  req: Request,
): Promise<{ ok: true; value: unknown } | { ok: false }> => {
  try {
    const value: unknown = await req.json();
    return { ok: true, value };
  } catch (_error) {
    return { ok: false };
  }
};

const handlePutNote = async (
  req: Request,
  noteId: string,
  device: DeviceRecord,
  db: SyncDatabase,
): Promise<Response> => {
  const jsonResult = await readJsonBody(req);
  if (!jsonResult.ok) {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsedBody = PutNoteRequestSchema.safeParse(jsonResult.value);
  if (!parsedBody.success) {
    return Response.json(
      { error: "invalid_request", issues: parsedBody.error.issues },
      { status: 400 },
    );
  }

  if (parsedBody.data.encoding === "e2e-v1") {
    return Response.json({ error: "unsupported_encoding" }, { status: 400 });
  }

  const computedHash = sha256Hex(parsedBody.data.content);
  if (parsedBody.data.contentHash !== undefined && parsedBody.data.contentHash !== computedHash) {
    return Response.json({ error: "content_hash_mismatch" }, { status: 400 });
  }

  const outcome = db.putNote({
    noteId,
    path: parsedBody.data.path,
    baseRev: parsedBody.data.baseRev,
    encoding: parsedBody.data.encoding,
    content: parsedBody.data.content,
    contentHash: computedHash,
    deviceId: device.id,
  });

  if (outcome.kind === "conflict") {
    return Response.json(ConflictResponseSchema.parse(outcome.response), { status: 409 });
  }

  return Response.json(PutNoteResponseSchema.parse(outcome.response), { status: 200 });
};

const handleDeleteNote = (
  url: URL,
  noteId: string,
  device: DeviceRecord,
  db: SyncDatabase,
): Response => {
  const baseRev = parseNonNegativeIntParam(url.searchParams.get("baseRev"));
  if (baseRev === null) {
    return Response.json({ error: "invalid_base_rev" }, { status: 400 });
  }

  const outcome = db.deleteNote({
    noteId,
    baseRev,
    deviceId: device.id,
  });

  if (outcome.kind === "not_found") {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  if (outcome.kind === "conflict") {
    return Response.json(ConflictResponseSchema.parse(outcome.response), { status: 409 });
  }

  return Response.json(DeleteNoteResponseSchema.parse(outcome.response), { status: 200 });
};

const handleGetChanges = (url: URL, device: DeviceRecord, db: SyncDatabase): Response => {
  const sinceParam = url.searchParams.get("since");
  const since = sinceParam === null ? 0 : parseNonNegativeIntParam(sinceParam);
  if (since === null) {
    return Response.json({ error: "invalid_since" }, { status: 400 });
  }

  const limitParam = url.searchParams.get("limit");
  let limit = DEFAULT_CHANGES_LIMIT;
  if (limitParam !== null) {
    const parsedLimit = parseNonNegativeIntParam(limitParam);
    if (parsedLimit === null) {
      return Response.json({ error: "invalid_limit" }, { status: 400 });
    }
    limit = Math.min(MAX_CHANGES_LIMIT, Math.max(MIN_CHANGES_LIMIT, parsedLimit));
  }

  const payload = db.getChanges({
    since,
    limit,
    deviceId: device.id,
  });

  return Response.json(ChangesResponseSchema.parse(payload), { status: 200 });
};

export const createSyncHandler =
  (db: SyncDatabase): ((req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === "GET" && pathname === "/health") {
      return handleHealth(db.getJournalMode());
    }

    if (pathname.startsWith("/v1/")) {
      const token = parseBearerToken(req.headers.get("authorization"));
      if (token === null) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      const device = db.authenticateToken(token);
      if (device === null) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      if (pathname.startsWith(NOTES_ROUTE_PREFIX)) {
        const rawNoteId = pathname.slice(NOTES_ROUTE_PREFIX.length);
        if (rawNoteId.includes("/")) {
          return Response.json({ error: "not_found" }, { status: 404 });
        }

        const decodedNoteId = decodeNoteId(rawNoteId);
        if (decodedNoteId === null) {
          return Response.json({ error: "invalid_note_id" }, { status: 400 });
        }

        const parsedNoteId = NoteIdSchema.safeParse(decodedNoteId);
        if (!parsedNoteId.success) {
          return Response.json(
            { error: "invalid_note_id", issues: parsedNoteId.error.issues },
            { status: 400 },
          );
        }

        if (req.method === "PUT") {
          return handlePutNote(req, parsedNoteId.data, device, db);
        }

        if (req.method === "DELETE") {
          return handleDeleteNote(url, parsedNoteId.data, device, db);
        }

        return Response.json({ error: "not_found" }, { status: 404 });
      }

      if (req.method === "GET" && pathname === CHANGES_ROUTE) {
        return handleGetChanges(url, device, db);
      }

      return Response.json({ error: "not_found" }, { status: 404 });
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  };

export type SyncServerOptions = {
  readonly db: SyncDatabase;
  readonly hostname?: string;
  readonly port?: number;
};

export type SyncServerInstance = {
  readonly server: ReturnType<typeof Bun.serve>;
  readonly url: string;
  readonly stop: (closeDatabase?: boolean) => Promise<void>;
};

export const createSyncServer = (options: SyncServerOptions): SyncServerInstance => {
  const hostname = options.hostname ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const handler = createSyncHandler(options.db);

  const server = Bun.serve({
    hostname,
    port,
    fetch: handler,
  });

  const stop = async (closeDatabase = false): Promise<void> => {
    await server.stop(true);
    if (closeDatabase) {
      options.db.checkpointAndClose();
    }
  };

  return {
    server,
    url: server.url.origin,
    stop,
  };
};
