# Revision, hash, and client-side 3-way merge sync

Because **Notes** are `.md` files that can also be edited outside the app on desktop ([ADR-0001](0001-markdown-files-as-source-of-truth.md)), we decided to build a custom protocol based on **Revision**, content hash, and **Base Snapshot**, with optimistic concurrency (`baseRev`) on the server and conflict resolution on the client. The MVP can operate with LWW + **Conflict Copy** and evolve into line-based **3-way merge** on the client without changing the server protocol.

## Options Considered

- **CRDT (e.g., Yjs, Automerge, Loro)**: ideal for simultaneous real-time collaboration, but requires maintaining parallel binary state for each `.md` file, synthesizing operations via diff on every external edit, and delegating the core of the sync engine to a third-party library.
- **Pure LWW (no merge and no base history)**: simple to implement, but generates frequent duplicates whenever the user edits different regions of the same **Note** on two offline **Devices**.

## Consequences

- The server never needs to parse Markdown content to order **Revisions** or detect conflicts — it only validates optimistic concurrency (`baseRev` vs current revision) and manages the incremental cursor and **Tombstones**.
- The client needs to persist the **Base Snapshot** (last synced content) and the last hash/revision of each **Note** to distinguish local, remote, and concurrent changes.
- The sync engine remains custom, predictable, testable, and free of coupling to opaque binary formats alongside `.md` files.
