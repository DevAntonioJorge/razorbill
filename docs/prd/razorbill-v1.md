# PRD: razorbill v1

## Problem

The user needs an Obsidian-style Markdown note editor that works reliably on both desktop and Android, without relying on proprietary sync services and while preserving real file portability on desktop. At the same time, the project serves as a technical portfolio piece, requiring genuine architectural decisions — especially a custom sync engine — rather than simply wrapping third-party services.

## Audience and Goals

- **Personal use (primary)**: daily use on desktop and Android for capturing, organizing, and consulting Markdown notes with reliable synchronization even after offline periods.
- **Technical portfolio**: demonstrate end-to-end TypeScript local-first architecture, clean separation between domain and platforms, a custom sync protocol with deterministic conflict resolution, and lean self-hosted deployment.

### Success Criteria

- Create, edit, rename, move, and delete **Notes** on desktop and Android with consistent incremental synchronization between both **Devices**.
- Open and edit **Notes** from the **Vault** on desktop with external tools (e.g., text editor, Git, terminal) without corrupting data or losing changes after syncing.
- Zero silent data loss in concurrent offline editing scenarios (conflicting changes produce a clean merge or a **Conflict Copy**).
- Navigate between **Notes** using **Wikilinks**, inspect **Backlinks**, filter by **Tags**, and find content quickly via local search.
- Spin up the self-hosted sync server simply as a single-user instance authenticated by **Device Tokens**.

## Scope (In Scope — v1)

- **Vault and Note management**: folder hierarchy, creating, reading, editing, renaming, moving, and deleting (with **Tombstones**) `.md` **Notes**.
- **Markdown editor**: comfortable Markdown editing and reading on desktop and Android.
- **Obsidian-style organization and navigation**:
  - **Wikilinks** (`[[Note]]`) with direct navigation and updates on in-app renames.
  - **Backlinks** automatically derived from existing references in the **Vault**.
  - **Tags** for classification and filtering across folders.
  - Quick search by title and content.
- **Custom sync between desktop and Android**:
  - Self-hosted single-user sync server with revocable **Device Token** authentication.
  - Offline-first operation with incremental sync by **Revision** and conflict detection based on hash and **Base Snapshot**.
  - Initial conflict resolution delivering LWW + **Conflict Copy**, evolving to client-side 3-way merge over the same **Revision** protocol.
- **Per-platform portability**:
  - On desktop: **Notes** stored as real `.md` files in a user-chosen folder, editable externally.
  - On Android: **Notes** stored as real `.md` files in the app's private folder (without direct external access).

## Out of Scope (Non-Goals — v1)

- Attachments and binary files (images, PDFs, and a dedicated blob endpoint).
- Graph view, visual canvas, and plugin or custom theme systems.
- End-to-end encryption (E2E / zero-knowledge server).
- Multi-user support, public account registration, or real-time multi-cursor collaboration.
- Access to external user folders on Android (via Scoped Storage / SAF).
- Standalone web client (out of scope for v1).

## Key Decisions

- Real `.md` files are the source of truth ([ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md)).
- **Electron** (desktop) and **Capacitor** (Android) clients over a shared TypeScript core ([ADR-0002](../adr/0002-electron-and-capacitor-shells.md)).
- Custom protocol based on **Revision**, hash, and **Base Snapshot**, with client-side 3-way merge ([ADR-0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md)).
- Custom TypeScript/Bun server compiled as a single binary, single-user with **Device Tokens**, and no E2E in v1 ([ADR-0004](../adr/0004-self-hosted-bun-single-user-sync-server.md)).

## Assumptions and Risks

- **Assumption**: only desktop experiences external edits made outside the app; on Android, only the app itself modifies **Notes**.
- **Risk — external rename on desktop**: when an `.md` file is renamed or moved outside the app (VS Code, Git, terminal), the internal identifier may not be preserved automatically, potentially appearing as a delete + create.
- **Risk — cross-platform behavior divergence**: Android WebView and desktop differ in keyboard, IME, lifecycle, and Markdown editor performance; validate early on a real device.
- **Risk — server packaging**: Bun single-binary compilation needs early validation on the target hosting platform (e.g., Linux x64/ARM) and with local database access.
- **Risk — security evolution**: without E2E in v1, data confidentiality in transit and at rest depends on HTTPS/TLS and the security of the self-hosted environment.

## Open Questions (for `to-spec` / prototype)

- Which Markdown editing mode will be the default in v1 (inline *Live Preview* vs *Source + Preview*)?
- Which shared web UI stack and local index will be adopted in the clients?
- How should desktop classify external renames (short-window hash heuristic vs always treating as delete + create in v1)?
- What will be the exact flow for issuing, listing, and revoking **Device Tokens** on the server?
- Is it worth including a versioned payload encoding envelope field from v1 onward to ease eventually adding E2E later?
