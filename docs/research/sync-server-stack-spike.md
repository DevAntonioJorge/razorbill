# Spike Report: Hono, tRPC, and Better Auth vs Current `sync-server` Stack (Issue #22)

> **Context:** [Issue #22 — Future spike: evaluate Hono, tRPC, and Better Auth vs current sync-server stack](https://github.com/DevAntonioJorge/razorbill/issues/22) · [ADR-0006](../adr/0006-cloudflare-workers-d1-sync-and-tag-releases.md) · [Issue #21 — Raw D1 SQL vs Drizzle](https://github.com/DevAntonioJorge/razorbill/issues/21)
> **Toolchain baseline:** `bun@1.5.0`, `node@26.15.1`, `zod@4.6.7`, `typescript@7.1.2`.
> **Packages tested (2026-12-29):** `wrangler@4.177.0`, `workerd@1.20261217.1`, `miniflare@5.20261217.1`, `hono@5.0.6`, `@trpc/server@11.37.2`, `@trpc/client@11.37.2`, `better-auth@1.7.32`, `@better-auth/api-key@1.7.32`, `@better-auth/core@1.7.32`, `@noble/hashes@2.5.1`, `kysely@0.29.10`.
> **Method:** Built throwaway prototypes outside the repo (`/tmp/razorbill-spike-22`, leaving `apps/`, `packages/`, `package.json`, `bun.lock`, and `CONSTRAINTS.md` untouched). Ported all 6 routes from `apps/sync-server/src/server.ts` (`GET /health`, `POST /v1/auth/register`, `POST /v1/auth/login`, `PUT /v1/notes/:id`, `DELETE /v1/notes/:id`, `GET /v1/changes`) plus CORS, Bearer auth, URL-encoded `noteId` handling, and Zod validation against an identical stub DB. Measured Worker bundle sizes (`wrangler deploy --dry-run --minify`, `compatibility_date = "2026-12-17"`, gzip level 6), client bundle sizes (`bun build --minify --target=browser`), in-process handler dispatch (10,000 req, Bun 1.5.0), `workerd` loopback latency (`wrangler dev --local`, 30 warmup + 150 measured req), URL-encoded `noteId` edge cases, password hashing CPU cost inside `workerd` / Node / Bun, and Better Auth D1 boot + `/api/auth/sign-up/email`.

---

## 1. Summary Table

| Criterion | Native `Request -> Response` + REST/Zod + Custom Auth (current) | Hono (`hono` / `hono/tiny`) | tRPC (`@trpc/server` + `@trpc/client`) | Better Auth (`better-auth` + `@better-auth/api-key`) |
| :--- | :--- | :--- | :--- | :--- |
| **Worker bundle (raw / gzip L6)** | **466.74 / 99.11 KiB** *(incl. Zod v4)* | 487.11 / 107.30 KiB (`+8.19 KiB gz`) · tiny: 480.29 / 104.42 KiB (`+5.31 KiB gz`) | 515.72 / 115.53 KiB (`+16.42 KiB gz`) | `minimal`: 547.44 / 161.72 KiB (`+62.61 KiB gz`) · `minimal + apiKey`: 722.16 / 199.69 KiB (`+100.58 KiB gz`) · `core + D1 + apiKey`: 969.26 / 257.69 KiB (`+158.58 KiB gz`) |
| **Client bundle delta (raw / gz)** | `fetch` only: 0.85 / 0.37 KiB · w/ Zod: 88.89 / 25.14 KiB | None (same REST contract) | `httpLink`: +17.87 / +5.96 KiB · `httpBatchLink`: +19.56 / +6.59 KiB *(over `fetch`, does not replace Zod in `core`)* | Optional client package (not needed for Bearer sync calls) |
| **CPU time vs Workers Free (10 ms)** | Routing: **3.6–14.6 µs** *(current `argon2id` must be replaced for Workers Free)* | Routing: 6.6–18.1 µs (`tiny`: 7.7–15.2 µs) | Routing: 32.2–41.2 µs *(2.8–9× slower than native, still < 0.05 ms)* | Default `scrypt` (`N=16384, r=16, p=1`, 32 MiB): **60 ms median** in `workerd` (`node:crypto`) / **95 ms** (`@noble/hashes`); `/sign-up/email`: **88–95 ms** — **exceeds 10 ms Free cap** |
| **Mobile / Desktop Device Token UX** | Exact fit: `Authorization: Bearer rzb_...`, `label`, `token_prefix`, `last_cursor`, `last_seen_at`, `revoked_at` | Same (middleware only) | Worse: RPC wraps verbs & errors; requires Bearer header link | Partial mismatch: `apiKey` defaults to `x-api-key` header, no typed `last_cursor`/`revoked_at`, CSRF `Origin` check returns `403 INVALID_ORIGIN` unless configured |
| **Auth DB schema overhead** | **2 tables, 13 columns** (`users`, `devices`) | Same | Same | **4 tables, 34 columns** (core) · **5 tables, 56 columns** (core + `apikey`) |
| **Type safety** | Shared Zod schemas in `@razorbill/protocol`; manual route/URL wiring | Typed middleware `Variables`, `c.req.param` | End-to-end inferred RPC types without codegen | Strong typed auth endpoints & plugins |
| **Maintenance overhead** | **Low** (244 LOC handler; 0 extra HTTP/auth deps) | Low (`229` LOC, `-15` lines; +1 dep) | Medium (custom `errorFormatter`, stack-leak guard, loses REST semantics) | High for current scope (extra migrations, CSRF/origin tuning for Electron/Capacitor, custom password hasher required on Free plan) |
| **Recommendation** | **Baseline** | **Keep current** *(revisit `hono/tiny` if routes grow > ~10–15)* | **Keep current** *(do not adopt)* | **Keep current** *(revisit `better-auth/minimal` only if OAuth/reset/2FA are added)* |

> **Worker bundle note (`zod@4.6.7` + `wrangler@4.177.0`):** `wrangler deploy --dry-run --minify` produced `466.74 KiB` raw / `99.11 KiB` gz6 for `native-full` because Wrangler's esbuild settings retain Zod v4 locale and JSON Schema modules (99 inputs, incl. `compile.js`, `from-json-schema.js`, `locales/he.js`, `locales/ru.js`). By contrast, `bun build --minify --target=browser` tree-shook the same `worker-native.ts` to **94.24 KiB raw / 26.77 KiB gz6**. Deltas between native, Hono, and tRPC remain exact because all three import the identical Zod schema module.

---

## 2. Per-Piece Recommendations

Each piece was evaluated independently:

1. **Hono vs native `Request -> Response` (`server.ts`) — Keep current (native).**
   - On 6 routes, `hono/tiny` adds `+5.31 KiB` gzip (`+8.19 KiB` for full `hono`) with negligible latency difference, while saving only **15 lines of code** (`229` vs `244` LOC in the spike port).
   - That cost is small enough that Hono is **not** a bad choice later — revisit **selective adoption of `hono/tiny`** when the route surface grows meaningfully (e.g., device listing/revocation CRUD, OAuth callbacks, rate-limit middleware) where router ergonomics and composable middleware pay off.
2. **tRPC vs REST + `@razorbill/protocol` Zod — Keep current (REST + Zod).**
   - Server bundle grows `+16.42 KiB` gzip (`+48.99 KiB` raw) and client adds `+5.96–6.59 KiB` gzip without removing Zod (still required by `@razorbill/protocol` and `packages/core` runtime validation per `AGENTS.md`).
   - It breaks idiomatic HTTP semantics (`PUT`/`DELETE`, plain `GET /health` probes, non-TS `curl`/CLI usage) and forces `ConflictResponse` inside a `TRPCError` envelope that leaks stack traces by default unless stripped in a custom `errorFormatter`.
   - `HttpSyncTransport` already provides typed `Result<T, SyncError>` + `AbortSignal` cancellation cleanly with zero extra dependencies, and `@trpc/client` would not solve offline sync ergonomics.
3. **Better Auth vs custom email/password + revocable Device Tokens — Keep current (custom auth).**
   - Better Auth's default password hasher (`scrypt` `N=16384, r=16, p=1`, 32 MiB) takes **60–95 ms** in `workerd`, blowing past the **Cloudflare Workers Free 10 ms CPU cap** (requiring either a custom password hasher override or Workers Paid).
   - It expands the auth schema from **2 tables / 13 columns** to **5 tables / 56 columns** (with `@better-auth/api-key`), adds **+62.61 to +158.58 KiB gzip** to the Worker bundle, and still does not model `last_cursor`, `revoked_at`, or `Authorization: Bearer` API-key headers out of the box without configuration/metadata workarounds.
   - Re-evaluate **`better-auth/minimal`** with a custom Workers Free–safe hasher (or on Workers Paid) only if Razorbill later requires OAuth providers, email verification, password reset flows, or 2FA/passkeys.
   - **Action item regardless of this spike (for ADR-0006 migration):** replace `Bun.password` (`argon2id`) in `apps/sync-server/src/crypto.ts` with a Workers Free–safe hasher — see Section 3.3 for measured timings and the production `PBKDF2` 100,000-iteration hard cap trap.

---

## 3. Detailed Findings

### 3.1 Hono vs Native `Request -> Response`

#### Bundle size (`wrangler deploy --dry-run --minify`, `compatibility_date = "2026-12-17"`)

| Entry | Raw (B / KiB) | Gzip L6 (B / KiB) | Δ Gzip vs Native |
| :--- | ---: | ---: | ---: |
| `native-nozod` (minimal fetch) | 115 B (0.11 KiB) | 126 B (0.12 KiB) | — |
| `hono-tiny-nozod` (`hono/tiny`) | 13,545 B (13.23 KiB) | 5,713 B (5.58 KiB) | +5.46 KiB |
| `hono-nozod` (`hono`) | 20,585 B (20.10 KiB) | 8,581 B (8.38 KiB) | +8.26 KiB |
| `native-full` (6 routes + Zod) | 477,938 B (466.74 KiB) | 101,484 B (99.11 KiB) | — |
| `hono-tiny-full` (6 routes + CORS + Zod) | 491,814 B (480.29 KiB) | 106,924 B (104.42 KiB) | +5.31 KiB |
| `hono-full` (6 routes + CORS + Zod) | 498,799 B (487.11 KiB) | 109,873 B (107.30 KiB) | +8.19 KiB |

#### Latency (in-process Bun 1.5.0, 10,000 req; `workerd` loopback via `wrangler dev --local`, 150 req)

| Route | Native (in-proc / `workerd` med) | Hono (in-proc / `workerd` med) | `hono/tiny` (in-proc / `workerd` med) | tRPC (in-proc / `workerd` med) |
| :--- | ---: | ---: | ---: | ---: |
| `GET /health` | **3.6 µs** / 5.47 ms | 6.6 µs / 4.78 ms | 7.7 µs / 4.32 ms | 32.2 µs / 4.36 ms |
| `GET /v1/changes` | 9.4 µs / 5.11 ms | 8.9 µs / 4.37 ms | **8.1 µs** / 4.52 ms | 37.7 µs / 4.63 ms |
| `PUT /v1/notes/:id` | **14.6 µs** / 5.19 ms | 18.1 µs / 4.50 ms | 15.2 µs / 4.88 ms | 41.2 µs / 5.00 ms |
| `PUT` `409 Conflict` | — / 5.24 ms | — / 4.61 ms | — / 4.63 ms | — / 4.63 ms |

> Loopback `wrangler dev --local` latency is dominated by ~4–5 ms local proxy/socket overhead; the in-process dispatch column isolates pure JS routing + Zod cost. All four stacks are well under 0.05 ms (< 0.5% of the 10 ms Free CPU cap).

#### URL-encoded `noteId` edge cases (`workerd`)

| Raw path suffix (`PUT /v1/notes/<id>`) | Native | Hono |
| :--- | :--- | :--- |
| `abc%20def` | `200` (`noteId: "abc def"`) | `200` (`noteId: "abc def"`) |
| `caf%C3%A9` | `200` (`noteId: "café"`) | `200` (`noteId: "café"`) |
| `a%2Fb` | `200` (`noteId: "a/b"`) | `200` (`noteId: "a/b"`) |
| `%ZZ` | `400 invalid_note_id` | `400 invalid_note_id` |
| `a/b` | `404 not_found` | `404 not_found` |
| `""` (trailing slash `/v1/notes/`) | `400 invalid_note_id` | `404 not_found` |

*(Only divergence: trailing slash returns `400` in native vs `404` in Hono.)*

- **Boilerplate / Workers fit:** `worker-native.ts` = 244 LOC (current `apps/sync-server/src/server.ts` = 368 LOC incl. `Bun.serve` wiring); `worker-hono-base.ts` + `worker-hono.ts` = 229 LOC. Both use pure Web `Request`/`Response` and deploy cleanly to Cloudflare Workers with zero compatibility flags.

### 3.2 tRPC vs REST + `@razorbill/protocol` Zod

- **Bundle sizes:**
  - Server (`worker-trpc.ts`): **528,101 B (515.72 KiB) raw / 118,300 B (115.53 KiB) gz6** (`+48.99 KiB raw / +16.42 KiB gz6` over `native-full`).
  - Client (`bun build --minify --target=browser`):
    - `client-fetch-nozod`: **866 B (0.85 KiB) raw / 374 B (0.37 KiB) gz6**
    - `client-fetch-zod`: **91,020 B (88.89 KiB) raw / 25,739 B (25.14 KiB) gz6**
    - `client-trpc-httpLink`: **19,162 B (18.71 KiB) raw / 6,479 B (6.33 KiB) gz6** (`+17.87 KiB raw / +5.96 KiB gz6` over `client-fetch-nozod`)
    - `client-trpc-httpBatchLink`: **20,900 B (20.41 KiB) raw / 7,126 B (6.96 KiB) gz6** (`+19.56 KiB raw / +6.59 KiB gz6` over `client-fetch-nozod`)
  - Because `packages/core` and `packages/protocol` already bundle Zod for `NoteMetaSchema`, `DeviceStateSchema`, and runtime validation of external payloads (`AGENTS.md`), adopting `@trpc/client` is strictly additive on the client.
- **Concrete `409 Conflict` wire format (observed in `workerd`):**
  - REST returns `409` with the exact `ConflictResponseSchema` body: `{"conflict":true,"currentRev":5,"deleted":false,"note":{...}}`.
  - tRPC returns `409` (with custom `errorFormatter`) wrapped in JSON-RPC error shape, **including a full server `stack` trace by default**:
    ```json
    {"error":{"message":"conflict","code":-32009,"data":{"code":"CONFLICT","httpStatus":409,"stack":"TRPCError: conflict\n    at ...","path":"notes.put","conflict":{"conflict":true,"currentRev":5,"deleted":false,"note":{...}}}}}
    ```
  - Without a custom `errorFormatter`, `error.cause` (`ConflictResponse`) is dropped entirely.
- **HTTP semantics & non-TS clients:** `PUT /v1/notes/:id` and `DELETE /v1/notes/:id?baseRev=...` collapse into `POST /trpc/notes.put` and `POST /trpc/notes.delete`. Plain `GET /health` uptime probes become `GET /trpc/health` returning `{"result":{"data":{...}}}`.
- **Architecture boundaries & offline ergonomics:** `oxlint-plugin-razorbill` (`enforce-package-boundaries.ts`) forbids `node:`, `bun:`, `electron`, `@capacitor/`, `react*`, and editor/app imports in `packages/core`. `@trpc/client` uses standard `fetch` and supports per-call `{ signal }`, so it would **not** trip the boundary rule — the rejection is about HTTP contract fidelity, bundle/runtime overhead, and clean `Result<T, SyncError>` mapping (already handled in `packages/core/src/sync/http-transport.ts`).

### 3.3 Better Auth vs Custom Email/Password + Revocable Device Tokens

#### Worker bundle breakdown (`wrangler deploy --dry-run --minify`)

| Variant | Raw (KiB) | Gzip L6 (KiB) | Δ Gzip vs `native-full` |
| :--- | ---: | ---: | ---: |
| `better-auth/minimal` | 547.44 KiB | 161.72 KiB | +62.61 KiB |
| `better-auth/minimal` + `bearer()` + `apiKey()` | 722.16 KiB | 199.69 KiB | +100.58 KiB |
| `better-auth` (core, `nodejs_compat`) | 795.26 KiB | 219.93 KiB | +120.82 KiB |
| `better-auth` + `bearer()` + `apiKey()` (D1) | 969.26 KiB | 257.69 KiB | +158.58 KiB |

Top package contributors in `better-auth` core (metafile, bytes in minified output): `kysely` (`197.8 KiB`), `better-auth` (`195.9 KiB`), `@better-auth/core` (`140.1 KiB`), `zod` (`105.1 KiB`), `jose` (`47.3 KiB`), `@better-auth/kysely-adapter` (`26.2 KiB`), `better-call` (`19.9 KiB`), `@noble/ciphers` (`13.5 KiB`), `@noble/hashes` (`11.0 KiB`), `@better-fetch/fetch` (`10.2 KiB`).

> Note: `better-auth/adapters/drizzle` failed to bundle without `drizzle-orm` installed (tracked separately in [issue #21](https://github.com/DevAntonioJorge/razorbill/issues/21)). Passing a Cloudflare D1 binding (`env.DB`) directly to `betterAuth({ database: env.DB })` worked out of the box in `better-auth@1.7.32`.

#### Database schema overhead

- **Razorbill current (`apps/sync-server/src/db.ts`):** **2 tables, 13 columns**
  - `users` (4 cols): `id`, `email`, `password_hash`, `created_at`
  - `devices` (9 cols): `id`, `user_id`, `label`, `token_prefix`, `token_hash`, `last_cursor`, `created_at`, `last_seen_at`, `revoked_at`
- **Better Auth `1.7.32` core:** **4 tables, 34 columns**
  - `user` (7), `session` (8), `account` (13), `verification` (6)
- **Better Auth `1.7.32` core + `@better-auth/api-key@1.7.32`:** **5 tables, 56 columns**
  - Adds `apikey` (22 cols: `id`, `configId`, `name`, `start`, `referenceId`, `prefix`, `key`, `refillInterval`, `refillAmount`, `lastRefillAt`, `enabled`, `rateLimitEnabled`, `rateLimitTimeWindow`, `rateLimitMax`, `requestCount`, `remaining`, `lastRequest`, `expiresAt`, `createdAt`, `updatedAt`, `permissions`, `metadata`).

#### Password hashing CPU benchmark vs Cloudflare Workers Free 10 ms cap

Better Auth (`@better-auth/utils@0.5.3`) selects `node:crypto.scrypt` under the `"workerd"` and `"node"` export conditions (falling back to `@noble/hashes/scrypt.js` elsewhere), with fixed defaults **`N=16384, r=16, p=1, dkLen=64`** (`maxmem = 128 * N * r * 2 = 64 MiB`; working memory = **32 MiB** per concurrent hash against a **128 MB** Worker isolate limit).

| Algorithm | `workerd` median (min–max) | Node 26.15.1 median | Bun 1.5.0 median | Fits 10 ms Free CPU cap? |
| :--- | ---: | ---: | ---: | :--- |
| `PBKDF2-SHA256` 10,000 iters | **1.00 ms** (1–2) | 1.60 ms | 1.37 ms | Yes |
| `PBKDF2-SHA256` 50,000 iters | **6.00 ms** (5–6) | 7.22 ms | 5.70 ms | Yes *(with headroom)* |
| `PBKDF2-SHA256` 100,000 iters *(prod cap)* | **12.00 ms** (11–12) | 15.20 ms | 10.98 ms | **Marginal / exceeds** |
| `PBKDF2-SHA256` 210,000 iters | 25.00 ms (23–26) | — | — | **No** *(throws on prod `workerd`!)* |
| `node:crypto.scrypt` `N=4096, r=8, p=1` | **7.00 ms** (7–8) | 6.31 ms | 6.77 ms | Yes *(tight headroom)* |
| `node:crypto.scrypt` `N=16384, r=8, p=1` | 30.00 ms (28–40) | 29.45 ms | 25.56 ms | **No** |
| `node:crypto.scrypt` `N=16384, r=16, p=1`\* | 60.00 ms (53–84) | 64.61 ms | 49.93 ms | **No (6× over)** |
| `@noble/hashes` `scrypt` `N=16384, r=8, p=1` | 50.00 ms (39–59) | 41.41 ms | 36.95 ms | **No** |
| `@noble/hashes` `scrypt` `N=16384, r=16, p=1`\* | 95.00 ms (81–105) | 79.06 ms | 65.55 ms | **No (9.5× over)** |

*\*Better Auth default parameters. `performance.now()` in `workerd` is quantized to 1 ms increments. Measured on local Linux x64 CPU; production edge CPU speed varies by PoP hardware.*

- **Cloudflare `PBKDF2` trap:** Production Cloudflare Workers hard-caps `crypto.subtle` PBKDF2 at **100,000 iterations** (throwing `NotSupportedError` above 100k). Local `wrangler dev` **did not** reject `210,000` iterations in this spike — always test production-bound PBKDF2 limits on Cloudflare directly.

#### Runtime & Device Token UX notes

- **Runtime (`workerd@1.20261217.1`, `compatibility_date = "2026-12-17"`):** The Better Auth bundle imports `node:crypto`. In local `wrangler dev`, both without and with `--compatibility-flag=nodejs_compat`, `/api/auth/ok` returned `200 {"ok":true}` and `/api/auth/sign-up/email` returned `200` (**95.3 ms** and **88.2 ms** end-to-end against local D1). Before creating the 5 tables, Better Auth returned `500 BetterAuthError: Database schema mismatch`.
- **Origin/CSRF trap for desktop & mobile:** Calling `POST /api/auth/sign-up/email` with `Origin: http://127.0.0.1:18830` against `baseURL: "http://localhost:8787"` returned `403 {"message":"Invalid origin","code":"INVALID_ORIGIN"}`. Electron and Capacitor Android clients sending an `Origin` header require explicit `trustedOrigins` configuration.
- **`@better-auth/api-key@1.7.32` UX:** Extracted out of `better-auth` into its own package. Uses SHA-256 + base64url hashing (`defaultKeyHasher`), supports `defaultPrefix: "rzb_"` and storing a display prefix (`start`, default length 6), and handles `enabled` / `lastRequest` / rate limits. However, it defaults to the `x-api-key` header (not `Authorization: Bearer`) and has no typed `last_cursor` or `revoked_at` columns for sync cursors or revocation timestamps.
- **Future needs vs cost:** Better Auth clearly wins if Razorbill later adds multi-provider OAuth, email verification, password reset, or 2FA/passkeys. For v1 email/password + single-user/small-scale revocable **Device Tokens**, maintaining `crypto.ts` + 2 SQL tables is substantially leaner and gives exact Workers Free CPU control.

### 3.4 Primary Sources

- [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) (Free plan 10 ms CPU cap, 128 MB isolate memory, 100k requests/day) and `workerd` Web Crypto PBKDF2 100,000-iteration cap
- Installed source inspected directly: `@better-auth/utils@0.5.3` (`dist/password.mjs`, `dist/password.node.mjs`, `package.json` `"workerd"` export condition), `better-auth@1.7.32` (`dist/crypto/password.mjs`, `getAuthTables`), `@better-auth/api-key@1.7.32` (`dist/index.mjs`: `defaultKeyHasher`, `apiKeyHeaders`)
- Current repo implementation: [server.ts](../../apps/sync-server/src/server.ts), [db.ts](../../apps/sync-server/src/db.ts), [crypto.ts](../../apps/sync-server/src/crypto.ts), [http-transport.ts](../../packages/core/src/sync/http-transport.ts), [schemas.ts](../../packages/protocol/src/schemas.ts)

---

## 4. Open / Follow-up Validation

- **Production Cloudflare Workers edge CPU timing:** All CPU timings above ran on local Linux x64 hardware (`wrangler dev --local`, quantized to 1 ms). Before shipping auth on Workers Free, benchmark the chosen password hasher (`PBKDF2-SHA256` 50k–100k or `node:crypto.scrypt` `N=4096, r=8, p=1`) on a real deployed Worker with Workers Observability CPU metrics to confirm headroom under the 10 ms limit (and confirm `nodejs_compat` behavior in production if `node:crypto` is used).
- **Zod v4 + Wrangler tree-shaking:** Check whether upgrading `wrangler` or switching the Worker pre-bundle step reduces the `466.74 KiB` raw / `99.11 KiB` gz6 Zod v4 bundle toward the `94.24 KiB` raw / `26.77 KiB` gz6 achieved by `bun build --minify` (cold-start parse impact).
- **D1 write latency & SQL vs Drizzle:** Out of scope here — covered separately by [issue #21](https://github.com/DevAntonioJorge/razorbill/issues/21).
