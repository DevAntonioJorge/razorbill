# Technical Spec: razorbill v1

> **Status:** Draft for review (ready to break down into GitHub Issues after confirmation)
> **Sources:** [PRD razorbill v1](../prd/razorbill-v1.md) · [GLOSSARY](../../GLOSSARY.md) · ADRs [0001](../adr/0001-markdown-files-as-source-of-truth.md), [0002](../adr/0002-electron-and-capacitor-shells.md), [0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md), [0004](../adr/0004-self-hosted-bun-single-user-sync-server.md), [0005](../adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md)
> **Empirical evidence:** branch `spike/v1-validation` (commit `9e98260`, throwaway outside `main`)

---

## 1. Closed Decisions

| Topic | Decision for v1 | Basis / Validation |
| :--- | :--- | :--- |
| Source of truth | Real `.md` files on disk (user-chosen folder on desktop; private sandbox on Android). | [ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md) |
| Platform shells | **Electron** (desktop) and **Capacitor** (Android) over a shared TypeScript core and `FileSystemAdapter`. | [ADR-0002](../adr/0002-electron-and-capacitor-shells.md) |
| Shared UI stack | **React** (TypeScript + Vite) consuming the shared core. | Post-spike decision |
| Default Markdown editor | **CodeMirror 6** in inline *Live Preview* mode by default, with a quick toggle to *Source*. | Spike 4 (`spikes/04-cm6-editor`, ~181 kB gzip) + future validation on real Android |
| Local index | Pure in-memory TypeScript shared between desktop and Android (sync metadata persisted on disk/IndexedDB). | Spike 3 (`spikes/03-local-index-bench`) |
| External rename classification (desktop) | `guarded-hash` heuristic in a ~300 ms window (`>= 32 B`, unique hash in `deleted`/`created`, and 0 surviving copies in the **Vault**); ambiguities fall back to delete + create. | Spike 2 (`spikes/02-rename-heuristic`: 8/11 OK, 0 false positives) |
| Sync and conflicts | Custom protocol by **Revision**, SHA-256 hash, and **Base Snapshot**, optimistic concurrency (`baseRev`) on the server; phase 1 LWW + **Conflict Copy** evolving to line-based **3-way merge** on the client. | [ADR-0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md) |
| Payload envelope | Versioned `encoding: "plain" \| "e2e-v1"` field from v1 onward in the `notes`/`revisions` tables and JSON wire format (no encryption in v1). | Spike 1 + future evolution readiness |
| Sync server | **Bun** compiled into a single binary (`linux-x64`), `bun:sqlite` in WAL mode, single-user, no E2E in v1. | [ADR-0004](../adr/0004-self-hosted-bun-single-user-sync-server.md) + Spike 1 (`231 ms` build, `154 MB`, `~1 ms` startup, `~24.6 MB` RSS) |
| **Device Tokens** | CLI subcommands built into the binary itself (`token:create`, `token:list`, `token:revoke`); only `SHA-256(token)` + displayable prefix + cursor per **Device** in SQLite. | Spike 1 (`spikes/01-bun-compile-sqlite`) |

> Research on alternative editors (**TanStack Markdown**, **Highlights**, and block editors like **BlockNote** with `.md` round-trip) is tracked for post-v1 in [#1](https://github.com/DevAntonioJorge/razorbill/issues/1).

---

## 2. Module Architecture and Boundaries

Bun + Vite+ (`vp`) monorepo in TypeScript (see [ADR-0005](../adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md)):

```text
packages/
  core/          # Pure domain, FileSystemAdapter, Markdown parser, local index,
                 # guarded-hash detector, sync engine, and 3-way merge (no DOM/Node/Capacitor)
  protocol/      # Shared wire types and schemas between clients and Bun server
  editor/        # CodeMirror 6 integration (Live Preview + Source toggle + Wikilinks/Tags)
  ui/            # Shared React application (Vault tree, search, Backlinks, Tags, conflicts)
apps/
  desktop/       # Thin Electron shell (IPC, fs + native watcher, metadata persistence)
  mobile/        # Thin Capacitor Android shell (private sandbox Filesystem, lifecycle)
  sync-server/   # Bun HTTP server + SQLite WAL + Device Token CLI
```

### Boundary invariants
- `packages/core` and `packages/protocol` **do not** import Electron, Capacitor, `node:fs`, or DOM APIs — allowing the entire domain and sync engine to be tested in memory or against a scratch folder.
- `FileSystemAdapter` exposes minimal, deterministic operations (`read`, `write`, `delete`, `move`, `list`, `stat`, `hash`) with normalized POSIX relative paths (`/`).
- On desktop, only the Electron shell watches external mutations (`watch`) and feeds `packages/core`'s `guarded-hash` classifier. On Android, all mutations go through the app itself ([ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md)).

---

## 3. Local Data Model and Persistence

### 3.1 `.md` files (source of truth)
- Paths relative to the **Vault** root, always using `/` separators, with no `..` or absolute paths.
- Mandatory `.md` extension, UTF-8 encoding.
- App writes use atomic write (`.tmp` + rename over destination) where supported by the platform.

### 3.2 Local metadata per **Device** (auxiliary cache, rebuildable except sync state)
- `deviceState`: `{ serverUrl, deviceId, lastCursor }`.
- `noteMeta[noteId]`:
  - `path`: current relative path in the **Vault**.
  - `lastSyncedRev`: last confirmed **Revision** on the server (`0` if never synced).
  - `lastSyncedHash`: SHA-256 of the content confirmed at that **Revision**.
  - `lastLocalHash`: last SHA-256 observed on disk (to detect local dirty/external edits).
  - `deleted`: boolean indicating a pending/applied **Tombstone**.
  - `baseSnapshot`: exact content of the **Note** at `lastSyncedRev` (**Base Snapshot**).
- Recommended storage:
  - Desktop: local SQLite file (outside the synced **Vault**, e.g., Electron `userData`) or app state directory.
  - Android: app private data folder (separate from the **Vault** `.md` folder), or IndexedDB/Preferences for cursor + snapshot files per `noteId`.
- **Rules:** never write internal metadata inside the user's `.md` tree; the **Base Snapshot** is never confused with a real **Note**.

---

## 4. Sync Protocol (v1)

### 4.1 Payload envelope
Every **Note** body transferred and persisted carries the explicit `encoding` field:

```ts
type PayloadEncoding = "plain" | "e2e-v1";
```

- In v1, the server accepts and returns only `"plain"`. Requests with `"e2e-v1"` are rejected with `400 unsupported_encoding` until E2E is implemented.
- **Note for future E2E:** when `"e2e-v1"` is introduced, `path` will also need to be handled (encrypted inside the envelope or replaced by opaque metadata) — in v1 `path` remains plaintext for debugging and simple sorting.

### 4.2 HTTP endpoints (`/v1`)
All routes except `/health` require `Authorization: Bearer <token>`.

| Method and route | Description | Rules and responses |
| :--- | :--- | :--- |
| `GET /health` | Liveness/readiness | `200 { ok: true, runtime, journalMode }` (no auth). |
| `PUT /v1/notes/:noteId` | Creates or updates a **Note** | Body: `{ path, baseRev, encoding, content, contentHash? }`.<br>If `baseRev !== currentRev` → `409 { conflict: true, currentRev, deleted, note }`.<br>If valid → `200 { noteId, rev, contentHash, encoding }`. |
| `DELETE /v1/notes/:noteId?baseRev=N` | Records a **Tombstone** | If missing → `404`.<br>If `baseRev !== currentRev` → `409 { conflict: true, currentRev, deleted }`.<br>If valid → `200 { noteId, rev, tombstone: true }`. |
| `GET /v1/changes?since=N&limit=500` | Incremental pull by **Revision** | Returns `{ cursor, hasMore, changes }` ordered by `rev ASC`. Updates `devices.last_cursor = MAX(last_cursor, cursor)`. |

### 4.3 Client sync algorithm (pull-first)
1. **Pull:** fetch pages from `GET /v1/changes?since=lastCursor` until `hasMore === false`.
2. **For each remote change `(noteId, rev, path, deleted, content, contentHash)`:**
   - **New remote and missing locally:** write `.md` (if not a **Tombstone**), save **Base Snapshot**, and set `lastSyncedRev = rev`.
   - **Clean local (`localHash === lastSyncedHash`):**
     - If `deleted`: remove local `.md` and mark **Tombstone**.
     - Otherwise: apply content (and rename if `path` changed), update **Base Snapshot**, and set `lastSyncedRev = rev`.
   - **Concurrent case (`localHash !== lastSyncedHash` and `rev > lastSyncedRev`):**
     - If `localHash === contentHash` (convergent): just update **Base Snapshot** and set `lastSyncedRev = rev`.
     - **Phase 1 (MVP):** keep the remote version at the main `path` and write the divergent local version as a **Conflict Copy** (`<name> (conflict <YYYY-MM-DD HHmm> <devicePrefix>).md`, new `noteId`), guaranteeing zero silent loss.
     - **Phase 2 (same protocol):** run line-based **3-way merge** (`baseSnapshot`, `localContent`, `remoteContent`). Clean merge → update local + schedule push with `baseRev = rev`. Conflicting hunks → write a **Conflict Copy** (or opt-in markers) without losing a single byte.
3. **Push:** send pending local mutations (`PUT` / `DELETE`) with `baseRev = lastSyncedRev`.
   - On `409 Conflict`, immediately rerun concurrent handling (pull + resolution) with bounded retries (e.g., 3 attempts).
4. **Cursor advance:** `lastCursor` is persisted locally only after the batch is successfully applied to disk.

---

## 5. Bun Server and **Device Tokens**

### 5.1 SQLite schema (`WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 3000`)
Minimal tables (validated in Spike 1):
- `meta (key PRIMARY KEY, value)` — `schema_version`.
- `devices (id, label, token_prefix, token_hash UNIQUE, last_cursor, created_at, last_seen_at, revoked_at)`.
- `notes (note_id PRIMARY KEY, path, current_rev, deleted, content_hash, encoding, content, updated_at, updated_by_device)`.
- `revisions (rev INTEGER PRIMARY KEY AUTOINCREMENT, note_id, path, deleted, content_hash, encoding, content, device_id, created_at)` + index `idx_revisions_note_id`.

### 5.2 CLI embedded in the single binary
The same executable serves the HTTP server and manages **Device Tokens**:
- `razorbill-sync serve` — starts the HTTP server (`RAZORBILL_DB`, `RAZORBILL_HOST`, `RAZORBILL_PORT`).
- `razorbill-sync token:create <label>` — generates `rzb_<random24-base64url>`, displays the raw value **once**, and stores only `SHA-256(token)` + `token_prefix`.
- `razorbill-sync token:list` — lists `id`, `label`, `token_prefix`, `last_cursor`, `created_at`, `last_seen_at`, `revoked_at`.
- `razorbill-sync token:revoke <deviceId>` — sets `revoked_at`; the next request from that **Device** receives `401`.

### 5.3 Packaging and operations
- Initial target: `bun build --compile --target=bun-linux-x64` (`231 ms`, `154 MB`, `~1 ms` startup, `~24.6 MB` RSS in Spike 1).
- **Deploy warning:** the default binary is dynamically linked to `glibc` (`/lib64/ld-linux-x86-64.so.2`). In containers, use a Debian slim / `distroless/cc` base (or validate a `musl` build before using Alpine).
- **Clean shutdown:** catch `SIGTERM` and `SIGINT`, stop the HTTP server, run `PRAGMA wal_checkpoint(TRUNCATE)`, and close the database.
- **TLS:** outside the binary in v1; recommend a reverse proxy (Caddy/Nginx/Cloudflare Tunnel) in front of the server.
- **Explicit v1 limitation:** there is no `revisions` compaction in the MVP; keeping full text history is cheap for single-user use, but add a maintenance note/command later if the database grows.

---

## 6. External Change Detection on Desktop (`guarded-hash`)

When the desktop watcher reports events in the **Vault** folder, group them in a **300 ms** debounce window and compare the previous snapshot with the current state on disk:

- File stays at the same `path` with a changed hash (including atomic `.tmp` + rename save) → **`update`** preserving `noteId`.
- File disappeared (`deleted`) and another appeared (`created`) in the same window:
  - Only classify as **`rename`** (preserving `noteId`) if **all** conditions hold:
    1. `bytes >= 32` (avoids merging empty files or short stubs like `# Todo\n`).
    2. The hash appears exactly **1 time** in `deleted` and **1 time** in `created`.
    3. There is no surviving copy with the same hash outside `created` (avoids false positives on `cp + rm`).
  - Otherwise → **`delete` (**Tombstone**) + `create` (new **Note**)**.

**Accepted and documented limitations:**
- `mv` followed by an edit within 300 ms (`S3`) falls back to `delete + create`.
- Simultaneous swap `a.md ↔ b.md` in the same window (`S11`) appears as two `update`s.
- Renames performed **inside the app** always preserve `noteId` and update **Wikilinks** across the **Vault**.

---

## 7. Local Index (**Wikilinks**, **Backlinks**, **Tags**, and Search)

Pure in-memory TypeScript implementation inside `packages/core` (based on Spike 3):
- Ignores content inside fenced code blocks (`` ``` ``) and inline code (`` `...` ``).
- Extracts **Tags** from YAML frontmatter (`tags: [a, b]` or `-` list) and inline `#tags`.
- Extracts **Wikilinks** `[[Target]]`, `[[Target|Alias]]`, and `[[Folder/Target#Section]]`, normalizing the key to lowercase without `.md`.
- Maintains incremental reverse maps (`backlinks`, `tagIndex`, `titleInverted`, `bodyInverted`).
- Updates are always per **Note** (`upsert`/`remove`), with `< 0.15 ms` p95 measured across 5,000 **Notes**.
- **Scale / memory note:** in Spike 3, 5,000 **Notes** (7.67 MB) used `~61 MB` of heap. For personal use (~500–2,000 **Notes**, `< 20 MB`), the pure in-memory index is sufficient. If usage on Android grows past 5k **Notes**, optimize by replacing `Set<string>` with integer IDs (`number`) or persisting a compact index in SQLite/IndexedDB.

---

## 8. React UI and CodeMirror 6 Editor

- **Editor (`packages/editor`):** CodeMirror 6 with Markdown extension and custom *Live Preview* plugin:
  - Default mode: **Live Preview** (scaled headings, `**bold**`, `*italic*`, `~~strikethrough~~`, inline code, blockquotes with markers hidden off the active line/cursor; clickable checkboxes; clickable `[[Wikilinks]]` with distinct styling for missing targets; `#tags` as chips).
  - Quick toggle (shortcut + topbar button): switches instantaneously between **Live Preview** and **Source**, preserving state, undo/redo history, and cursor position.
  - Ensure the **Wikilink** regex is restricted to a single line (`[^\]\n|#]+`) to avoid multiline `Decoration.replace` in `ViewPlugin`.
  - Test IME composition (accents, backspace, touch selection) on a real Android device as soon as the Capacitor shell is up.
- **React UI (`packages/ui`):**
  - Folder and **Note** navigation (create, in-app rename updating **Wikilinks**, move, delete).
  - **Backlinks** panel for the active **Note**, **Tag** filtering, and quick search by title/content (command palette / modal).
  - Discreet sync status indicator (online/syncing/offline/error/conflicts) and **Conflict Copy** review view.
  - Light/dark theme support respecting system `color-scheme: light dark`.

---

## 9. Testing Strategy and v1 Acceptance Criteria

- **Core unit/integration tests (in memory, no Electron/Android):**
  - `guarded-hash` classifier covering scenarios `S1`–`S11` from Spike 2.
  - Parser and local index (frontmatter, **Wikilinks** with alias/section, **Backlinks**, **Tags**, code-block guard, incremental reindexing, and **Wikilink** updates on internal rename).
  - Sync engine over an in-memory `FileSystemAdapter` simulating 2 offline/online **Devices**: create, edit, rename, delete (**Tombstone** with no resurrection), convergence, conflict (`409` → **Conflict Copy** → phase 2 **3-way merge**).
- **Bun server contract tests:**
  - **Device Token** auth/revocation, `baseRev` optimistic concurrency, **Tombstone**, paginated incremental cursor, rejection of `encoding: "e2e-v1"`, persistence across `SIGTERM` + restart.
- **Manual smoke test on real platforms:**
  - Desktop Electron: open an existing folder, edit externally in an editor/terminal, move a file (`mv`), and sync.
  - Android Capacitor: install APK, pair with server via **Device Token**, type with PT-BR IME in *Live Preview* and *Source*, toggle offline/online, and confirm convergence.

---

## 10. Recommended Implementation Order (Vertical Slices)

1. **Monorepo bootstrap + `packages/protocol` + `packages/core` (in-memory adapter + local index)**
2. **Bun server (`apps/sync-server`) + **Device Token** CLI + `linux-x64` binary build**
3. **Sync engine (phase 1: pull-first, cursor, **Tombstones**, LWW + **Conflict Copy**) + in-memory multi-device tests**
4. **CodeMirror 6 editor (`packages/editor`: *Live Preview* + *Source* toggle) + React UI (`packages/ui`)**
5. **Desktop Electron shell (`apps/desktop`) with real `FileSystemAdapter` and `guarded-hash` watcher**
6. **Android Capacitor shell (`apps/mobile`) + real WebView/IME and offline/online sync validation**
7. **Sync engine evolution (phase 2): client-side line-based **3-way merge** over the same protocol**

---

## 11. Out of Scope in v1 / Future Evolution

- Attachments and binary files.
- Real E2E (`encoding: "e2e-v1"` + decision on `path` encryption).
- Graph view, canvas, plugins/custom themes, multi-user, and standalone web client.
- Research/spike on alternative editors (**TanStack Markdown**, **Highlights**, **BlockNote** + `.md` round-trip): [#1](https://github.com/DevAntonioJorge/razorbill/issues/1).
- Compaction/cleanup of old history in `revisions` on the server.
