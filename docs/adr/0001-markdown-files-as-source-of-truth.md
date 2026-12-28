# Real `.md` files as the source of truth

Because **razorbill** needs to support Obsidian-style personal use and maintain real portability with external tools (text editors, Git, terminal), we decided to store each **Note** as a real `.md` file on disk instead of using a local-first database as the primary store. On desktop, the **Vault** lives in a user-chosen folder; on Android, it lives in the app's private folder (sandbox), eliminating the need for external folder access (SAF / Scoped Storage).

## Options Considered

- **Local-first database (SQLite/IndexedDB) with `.md` import/export**: would simplify the sync engine (immutable IDs and no external edits), but would break the experience of opening the **Vault** folder directly in VS Code, terminal, or Git on desktop.
- **`.md` files in a shared folder on Android as well (via SAF)**: would allow external access on mobile, but introduces severe permission friction, lack of a reliable native file watcher, and more Kotlin code for a benefit the user does not need.

## Consequences

- Only desktop needs to handle external edit detection and conflicts originating outside the app; on Android, all mutations go through the app itself.
- An auxiliary local index is still needed for fast search, **Wikilinks**, **Backlinks**, **Tags**, and sync metadata (`noteId`, **Revision**, hash, and **Base Snapshot**).
- Renames and moves performed *outside* the app on desktop may not preserve the **Note** identity automatically without additional heuristics.
