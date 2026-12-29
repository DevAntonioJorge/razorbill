import {
  AuthResponseSchema,
  ChangesResponseSchema,
  ConflictResponseSchema,
  DeleteNoteResponseSchema,
  HealthResponseSchema,
  PutNoteResponseSchema,
  err,
  ok,
} from "@razorbill/protocol";
import type {
  AuthResponse,
  ChangesResponse,
  DeleteNoteResponse,
  HealthResponse,
  NoteId,
  PutNoteRequest,
  PutNoteResponse,
  Result,
} from "@razorbill/protocol";

import type { AbortedError, NetworkError, SyncError } from "../errors.ts";
import type { SyncTransport } from "../ports.ts";

export interface AuthenticateSyncAccountOptions {
  readonly baseUrl: string;
  readonly mode: "login" | "register";
  readonly email: string;
  readonly password: string;
  readonly deviceLabel?: string | undefined;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

export const authenticateSyncAccount = async (
  options: AuthenticateSyncAccountOptions,
  signal?: AbortSignal,
): Promise<Result<AuthResponse, SyncError>> => {
  if (signal?.aborted) {
    return err(createAbortedError());
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const endpoint = options.mode === "register" ? "/v1/auth/register" : "/v1/auth/login";
  const url = `${normalizeBaseUrl(options.baseUrl)}${endpoint}`;
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: options.email,
      password: options.password,
      ...(options.deviceLabel ? { deviceLabel: options.deviceLabel } : {}),
    }),
    ...(signal !== undefined ? { signal } : {}),
  };

  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    if (isAbortFailure(error, signal)) {
      return err(createAbortedError(error));
    }
    return err(createNetworkError("Sync server network request failed", undefined, error));
  }

  if (response.status === 401) {
    return err({ _tag: "UnauthorizedError", message: "Invalid email or password." });
  }
  if (response.status === 409) {
    return err(createNetworkError("An account with this email already exists.", response.status));
  }
  if (!response.ok) {
    return err(
      createNetworkError(
        `Authentication failed with status ${String(response.status)}`,
        response.status,
      ),
    );
  }

  const jsonResult = await readJsonSafely(response, signal);
  if (!jsonResult.ok) {
    return jsonResult;
  }

  const parsed = AuthResponseSchema.safeParse(jsonResult.value);
  if (!parsed.success) {
    return err(
      createNetworkError(
        "Invalid authentication response payload from sync server",
        response.status,
        parsed.error,
      ),
    );
  }

  return ok(parsed.data);
};

export interface HttpSyncTransportOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetch?: typeof globalThis.fetch;
}

const normalizeBaseUrl = (baseUrl: string): string => baseUrl.replace(/\/+$/, "");

const createAbortedError = (cause?: unknown): AbortedError =>
  cause === undefined
    ? { _tag: "AbortedError", message: "Sync request aborted" }
    : { _tag: "AbortedError", message: "Sync request aborted", cause };

const createNetworkError = (message: string, status?: number, cause?: unknown): NetworkError => {
  if (status !== undefined && cause !== undefined) {
    return { _tag: "NetworkError", message, status, cause };
  }
  if (status !== undefined) {
    return { _tag: "NetworkError", message, status };
  }
  if (cause !== undefined) {
    return { _tag: "NetworkError", message, cause };
  }
  return { _tag: "NetworkError", message };
};

const isAbortFailure = (error: unknown, signal?: AbortSignal): boolean => {
  if (signal?.aborted) {
    return true;
  }
  if (typeof error === "object" && error !== null && "name" in error) {
    return (error as { name?: unknown }).name === "AbortError";
  }
  return false;
};

const readJsonSafely = async (
  response: Response,
  signal?: AbortSignal,
): Promise<Result<unknown, SyncError>> => {
  try {
    const value: unknown = await response.json();
    return ok(value);
  } catch (error) {
    if (isAbortFailure(error, signal)) {
      return err(createAbortedError(error));
    }
    return err(
      createNetworkError("Failed to parse JSON response from sync server", response.status, error),
    );
  }
};

const parseConflictError = async (
  response: Response,
  noteId: NoteId,
  signal?: AbortSignal,
): Promise<SyncError> => {
  const jsonResult = await readJsonSafely(response, signal);
  if (!jsonResult.ok) {
    return jsonResult.error;
  }

  const parsed = ConflictResponseSchema.safeParse(jsonResult.value);
  if (!parsed.success) {
    return createNetworkError(
      "Invalid conflict payload from sync server",
      response.status,
      parsed.error,
    );
  }

  return {
    _tag: "ConflictError",
    noteId,
    conflict: parsed.data,
    message: `Revision conflict for note "${noteId}" (currentRev=${String(parsed.data.currentRev)})`,
  };
};

const isUnsupportedEncodingPayload = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  "error" in value &&
  (value as { error?: unknown }).error === "unsupported_encoding";

export class HttpSyncTransport implements SyncTransport {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: HttpSyncTransportOptions) {
    this.#baseUrl = normalizeBaseUrl(options.baseUrl);
    this.#token = options.token;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  async health(signal?: AbortSignal): Promise<Result<HealthResponse, SyncError>> {
    const responseResult = await this.#send(`${this.#baseUrl}/health`, { method: "GET" }, signal);
    if (!responseResult.ok) {
      return responseResult;
    }

    const response = responseResult.value;
    if (!response.ok) {
      return err(
        createNetworkError(
          `Sync server health check failed with status ${String(response.status)}`,
          response.status,
        ),
      );
    }

    const jsonResult = await readJsonSafely(response, signal);
    if (!jsonResult.ok) {
      return jsonResult;
    }

    const parsed = HealthResponseSchema.safeParse(jsonResult.value);
    if (!parsed.success) {
      return err(
        createNetworkError(
          "Invalid health response payload from sync server",
          response.status,
          parsed.error,
        ),
      );
    }

    return ok(parsed.data);
  }

  async putNote(
    noteId: NoteId,
    request: PutNoteRequest,
    signal?: AbortSignal,
  ): Promise<Result<PutNoteResponse, SyncError>> {
    const url = `${this.#baseUrl}/v1/notes/${encodeURIComponent(noteId)}`;
    const responseResult = await this.#send(
      url,
      {
        method: "PUT",
        headers: {
          authorization: `Bearer ${this.#token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(request),
      },
      signal,
    );
    if (!responseResult.ok) {
      return responseResult;
    }

    const response = responseResult.value;
    if (response.status === 401) {
      return err({ _tag: "UnauthorizedError", message: "Sync server rejected device token" });
    }
    if (response.status === 404) {
      return err({
        _tag: "NotFoundError",
        target: noteId,
        message: `Note "${noteId}" not found on sync server`,
      });
    }
    if (response.status === 409) {
      return err(await parseConflictError(response, noteId, signal));
    }
    if (response.status === 400) {
      const jsonResult = await readJsonSafely(response, signal);
      if (jsonResult.ok && isUnsupportedEncodingPayload(jsonResult.value)) {
        return err({
          _tag: "UnsupportedEncodingError",
          encoding: request.encoding,
          message: `Sync server rejected unsupported encoding "${request.encoding}"`,
        });
      }
      if (!jsonResult.ok && jsonResult.error._tag === "AbortedError") {
        return jsonResult;
      }
      return err(createNetworkError("Sync server rejected PUT note request", response.status));
    }
    if (!response.ok) {
      return err(
        createNetworkError(
          `PUT note failed with status ${String(response.status)}`,
          response.status,
        ),
      );
    }

    const jsonResult = await readJsonSafely(response, signal);
    if (!jsonResult.ok) {
      return jsonResult;
    }

    const parsed = PutNoteResponseSchema.safeParse(jsonResult.value);
    if (!parsed.success) {
      return err(
        createNetworkError(
          "Invalid PUT note response payload from sync server",
          response.status,
          parsed.error,
        ),
      );
    }

    return ok(parsed.data);
  }

  async deleteNote(
    noteId: NoteId,
    baseRev: number,
    signal?: AbortSignal,
  ): Promise<Result<DeleteNoteResponse, SyncError>> {
    const query = new URLSearchParams({ baseRev: String(baseRev) });
    const url = `${this.#baseUrl}/v1/notes/${encodeURIComponent(noteId)}?${query.toString()}`;
    const responseResult = await this.#send(
      url,
      {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${this.#token}`,
        },
      },
      signal,
    );
    if (!responseResult.ok) {
      return responseResult;
    }

    const response = responseResult.value;
    if (response.status === 401) {
      return err({ _tag: "UnauthorizedError", message: "Sync server rejected device token" });
    }
    if (response.status === 404) {
      return err({
        _tag: "NotFoundError",
        target: noteId,
        message: `Note "${noteId}" not found on sync server`,
      });
    }
    if (response.status === 409) {
      return err(await parseConflictError(response, noteId, signal));
    }
    if (!response.ok) {
      return err(
        createNetworkError(
          `DELETE note failed with status ${String(response.status)}`,
          response.status,
        ),
      );
    }

    const jsonResult = await readJsonSafely(response, signal);
    if (!jsonResult.ok) {
      return jsonResult;
    }

    const parsed = DeleteNoteResponseSchema.safeParse(jsonResult.value);
    if (!parsed.success) {
      return err(
        createNetworkError(
          "Invalid DELETE note response payload from sync server",
          response.status,
          parsed.error,
        ),
      );
    }

    return ok(parsed.data);
  }

  async getChanges(
    since: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<Result<ChangesResponse, SyncError>> {
    const query = new URLSearchParams({
      since: String(since),
      limit: String(limit),
    });
    const url = `${this.#baseUrl}/v1/changes?${query.toString()}`;
    const responseResult = await this.#send(
      url,
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${this.#token}`,
        },
      },
      signal,
    );
    if (!responseResult.ok) {
      return responseResult;
    }

    const response = responseResult.value;
    if (response.status === 401) {
      return err({ _tag: "UnauthorizedError", message: "Sync server rejected device token" });
    }
    if (response.status === 404) {
      return err({
        _tag: "NotFoundError",
        target: "/v1/changes",
        message: "Changes endpoint not found on sync server",
      });
    }
    if (!response.ok) {
      return err(
        createNetworkError(
          `GET changes failed with status ${String(response.status)}`,
          response.status,
        ),
      );
    }

    const jsonResult = await readJsonSafely(response, signal);
    if (!jsonResult.ok) {
      return jsonResult;
    }

    const parsed = ChangesResponseSchema.safeParse(jsonResult.value);
    if (!parsed.success) {
      return err(
        createNetworkError(
          "Invalid changes response payload from sync server",
          response.status,
          parsed.error,
        ),
      );
    }

    return ok(parsed.data);
  }

  async #send(
    url: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<Result<Response, SyncError>> {
    if (signal?.aborted) {
      return err(createAbortedError());
    }

    const requestInit: RequestInit = signal === undefined ? init : { ...init, signal };

    try {
      const response = await this.#fetch(url, requestInit);
      return ok(response);
    } catch (error) {
      if (isAbortFailure(error, signal)) {
        return err(createAbortedError(error));
      }
      return err(createNetworkError("Sync server network request failed", undefined, error));
    }
  }
}
