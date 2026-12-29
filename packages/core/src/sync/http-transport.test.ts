import { describe, expect, it, vi } from "vite-plus/test";

import { HttpSyncTransport, authenticateSyncAccount } from "./http-transport.ts";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const createTransport = (
  handler: typeof globalThis.fetch,
  baseUrl = "https://sync.example.com/",
  token = "dev-token-123",
): HttpSyncTransport => new HttpSyncTransport({ baseUrl, token, fetch: handler });

describe("HttpSyncTransport", () => {
  it("calls /health without requiring Authorization header and validates schema", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      jsonResponse({
        ok: true,
        runtime: "bun",
        journalMode: "wal",
      }),
    );

    const transport = createTransport(fetchMock);
    const result = await transport.health();

    expect(result).toEqual({
      ok: true,
      value: { ok: true, runtime: "bun", journalMode: "wal" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sync.example.com/health");
    expect(init?.method).toBe("GET");
    expect(init?.headers).toBeUndefined();
  });

  it("handles health non-2xx and invalid payloads", async () => {
    const failFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse({ ok: false }, 503))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    const transport = createTransport(failFetch);
    const statusErr = await transport.health();
    expect(statusErr.ok).toBe(false);
    if (!statusErr.ok) {
      expect(statusErr.error).toMatchObject({ _tag: "NetworkError", status: 503 });
    }

    const schemaErr = await transport.health();
    expect(schemaErr.ok).toBe(false);
    if (!schemaErr.ok) {
      expect(schemaErr.error).toMatchObject({ _tag: "NetworkError", status: 200 });
    }
  });

  it("sends bearer token on PUT /v1/notes/:noteId and URL-encodes noteId", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      jsonResponse({
        noteId: "note/with space",
        rev: 3,
        contentHash: "abc123",
        encoding: "plain",
      }),
    );

    const transport = createTransport(fetchMock);
    const result = await transport.putNote("note/with space", {
      path: "folder/hello.md",
      baseRev: 2,
      encoding: "plain",
      content: "hello",
      contentHash: "abc123",
    });

    expect(result).toEqual({
      ok: true,
      value: {
        noteId: "note/with space",
        rev: 3,
        contentHash: "abc123",
        encoding: "plain",
      },
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sync.example.com/v1/notes/note%2Fwith%20space");
    expect(init?.method).toBe("PUT");
    expect(init?.headers).toEqual({
      authorization: "Bearer dev-token-123",
      "content-type": "application/json",
    });
  });

  it("maps 401, 404, 409, 400 unsupported_encoding, 400 other, 500, and invalid JSON on PUT", async () => {
    const conflictPayload = {
      conflict: true,
      currentRev: 5,
      deleted: false,
      note: {
        noteId: "n1",
        rev: 5,
        path: "a.md",
        deleted: false,
        encoding: "plain",
        content: "server",
        contentHash: "h5",
        updatedAt: 1000,
      },
    };

    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
      .mockResolvedValueOnce(jsonResponse(conflictPayload, 409))
      .mockResolvedValueOnce(jsonResponse({ bad: true }, 409))
      .mockResolvedValueOnce(jsonResponse({ error: "unsupported_encoding" }, 400))
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_request" }, 400))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500))
      .mockResolvedValueOnce(new Response("not-json", { status: 200 }))
      .mockResolvedValueOnce(jsonResponse({ noteId: "n1", rev: -1 }, 200));

    const transport = createTransport(fetchMock);
    const req = { path: "a.md", baseRev: 1, encoding: "plain" as const, content: "x" };

    const r401 = await transport.putNote("n1", req);
    expect(r401.ok ? "" : r401.error._tag).toBe("UnauthorizedError");

    const r404 = await transport.putNote("n1", req);
    expect(r404.ok ? "" : r404.error._tag).toBe("NotFoundError");

    const r409 = await transport.putNote("n1", req);
    expect(r409.ok).toBe(false);
    if (!r409.ok) {
      expect(r409.error._tag).toBe("ConflictError");
      if (r409.error._tag === "ConflictError") {
        expect(r409.error.conflict).toEqual(conflictPayload);
      }
    }

    const r409Bad = await transport.putNote("n1", req);
    expect(r409Bad.ok ? "" : r409Bad.error).toMatchObject({ _tag: "NetworkError", status: 409 });

    const rEnc = await transport.putNote("n1", { ...req, encoding: "e2e-v1" });
    expect(rEnc.ok ? "" : rEnc.error).toMatchObject({
      _tag: "UnsupportedEncodingError",
      encoding: "e2e-v1",
    });

    const r400 = await transport.putNote("n1", req);
    expect(r400.ok ? "" : r400.error).toMatchObject({ _tag: "NetworkError", status: 400 });

    const r500 = await transport.putNote("n1", req);
    expect(r500.ok ? "" : r500.error).toMatchObject({ _tag: "NetworkError", status: 500 });

    const rBadJson = await transport.putNote("n1", req);
    expect(rBadJson.ok ? "" : rBadJson.error).toMatchObject({ _tag: "NetworkError", status: 200 });

    const rBadSchema = await transport.putNote("n1", req);
    expect(rBadSchema.ok ? "" : rBadSchema.error).toMatchObject({
      _tag: "NetworkError",
      status: 200,
    });
  });

  it("handles DELETE /v1/notes/:noteId success and error mappings", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse({ noteId: "n1", rev: 4, tombstone: true }))
      .mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
      .mockResolvedValueOnce(jsonResponse({ conflict: true, currentRev: 6, deleted: true }, 409))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 502))
      .mockResolvedValueOnce(jsonResponse({ noteId: "n1", rev: 4, tombstone: false }, 200));

    const transport = createTransport(fetchMock);

    const okRes = await transport.deleteNote("n1", 3);
    expect(okRes).toEqual({ ok: true, value: { noteId: "n1", rev: 4, tombstone: true } });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sync.example.com/v1/notes/n1?baseRev=3");
    expect(init?.method).toBe("DELETE");
    expect(init?.headers).toEqual({ authorization: "Bearer dev-token-123" });

    expect((await transport.deleteNote("n1", 3)).ok).toBe(false);
    const r404 = await transport.deleteNote("n1", 3);
    expect(r404.ok ? "" : r404.error._tag).toBe("NotFoundError");

    const r409 = await transport.deleteNote("n1", 3);
    expect(r409.ok ? "" : r409.error._tag).toBe("ConflictError");

    const r502 = await transport.deleteNote("n1", 3);
    expect(r502.ok ? "" : r502.error).toMatchObject({ _tag: "NetworkError", status: 502 });

    const rBad = await transport.deleteNote("n1", 3);
    expect(rBad.ok ? "" : rBad.error).toMatchObject({ _tag: "NetworkError", status: 200 });
  });

  it("handles GET /v1/changes success and error mappings", async () => {
    const payload = {
      cursor: 2,
      hasMore: true,
      changes: [
        {
          noteId: "n1",
          rev: 2,
          path: "a.md",
          deleted: false,
          encoding: "plain",
          content: "body",
          contentHash: "h2",
          updatedAt: 2000,
        },
      ],
    };

    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(payload))
      .mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500))
      .mockResolvedValueOnce(jsonResponse({ cursor: -1 }, 200));

    const transport = createTransport(fetchMock);

    const okRes = await transport.getChanges(1, 50);
    expect(okRes).toEqual({ ok: true, value: payload });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sync.example.com/v1/changes?since=1&limit=50");
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({ authorization: "Bearer dev-token-123" });

    const r401 = await transport.getChanges(1, 50);
    expect(r401.ok ? "" : r401.error._tag).toBe("UnauthorizedError");

    const r404 = await transport.getChanges(1, 50);
    expect(r404.ok ? "" : r404.error._tag).toBe("NotFoundError");

    const r500 = await transport.getChanges(1, 50);
    expect(r500.ok ? "" : r500.error).toMatchObject({ _tag: "NetworkError", status: 500 });

    const rBad = await transport.getChanges(1, 50);
    expect(rBad.ok ? "" : rBad.error).toMatchObject({ _tag: "NetworkError", status: 200 });
  });

  it("maps network failures and AbortSignal cancellations cleanly", async () => {
    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(abortErr);

    const transport = createTransport(fetchMock);

    const offlineRes = await transport.health();
    expect(offlineRes.ok).toBe(false);
    if (!offlineRes.ok) {
      expect(offlineRes.error._tag).toBe("NetworkError");
    }

    const abortRes = await transport.getChanges(0, 10);
    expect(abortRes.ok).toBe(false);
    if (!abortRes.ok) {
      expect(abortRes.error._tag).toBe("AbortedError");
    }

    const controller = new AbortController();
    controller.abort();
    const preAborted = await transport.putNote(
      "n1",
      { path: "a.md", baseRev: 0, encoding: "plain", content: "x" },
      controller.signal,
    );
    expect(preAborted.ok ? "" : preAborted.error._tag).toBe("AbortedError");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("authenticates accounts via register/login and maps error responses", async () => {
    const authPayload = {
      userId: "u-1",
      email: "dev@example.com",
      deviceId: "laptop",
      token: "rzb_tok_1",
    };
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(authPayload, 201))
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_credentials" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "email_exists" }, 409))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500))
      .mockResolvedValueOnce(jsonResponse({ bad: true }, 200))
      .mockRejectedValueOnce(new TypeError("offline"));

    const okRes = await authenticateSyncAccount({
      baseUrl: "https://sync.example.com/",
      mode: "register",
      email: "dev@example.com",
      password: "password123",
      deviceLabel: "laptop",
      fetch: fetchMock,
    });
    expect(okRes).toEqual({ ok: true, value: authPayload });

    const r401 = await authenticateSyncAccount({
      baseUrl: "https://sync.example.com",
      mode: "login",
      email: "dev@example.com",
      password: "wrongpassword",
      fetch: fetchMock,
    });
    expect(r401.ok ? "" : r401.error._tag).toBe("UnauthorizedError");

    const r409 = await authenticateSyncAccount({
      baseUrl: "https://sync.example.com",
      mode: "register",
      email: "dev@example.com",
      password: "password123",
      fetch: fetchMock,
    });
    expect(r409.ok ? "" : r409.error).toMatchObject({ _tag: "NetworkError", status: 409 });

    const r500 = await authenticateSyncAccount({
      baseUrl: "https://sync.example.com",
      mode: "login",
      email: "dev@example.com",
      password: "password123",
      fetch: fetchMock,
    });
    expect(r500.ok ? "" : r500.error).toMatchObject({ _tag: "NetworkError", status: 500 });

    const rBad = await authenticateSyncAccount({
      baseUrl: "https://sync.example.com",
      mode: "login",
      email: "dev@example.com",
      password: "password123",
      fetch: fetchMock,
    });
    expect(rBad.ok ? "" : rBad.error).toMatchObject({ _tag: "NetworkError", status: 200 });

    const rOffline = await authenticateSyncAccount({
      baseUrl: "https://sync.example.com",
      mode: "login",
      email: "dev@example.com",
      password: "password123",
      fetch: fetchMock,
    });
    expect(rOffline.ok ? "" : rOffline.error._tag).toBe("NetworkError");

    const controller = new AbortController();
    controller.abort();
    const rAborted = await authenticateSyncAccount(
      {
        baseUrl: "https://sync.example.com",
        mode: "login",
        email: "dev@example.com",
        password: "password123",
        fetch: fetchMock,
      },
      controller.signal,
    );
    expect(rAborted.ok ? "" : rAborted.error._tag).toBe("AbortedError");
  });
});
