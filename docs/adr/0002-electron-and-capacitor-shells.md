# Electron and Capacitor over a TypeScript core

To keep the project almost entirely in TypeScript and reduce friction with the filesystem on desktop and mobile APIs on Android, we decided to use **Electron** (desktop) and **Capacitor** (Android) as thin shells over a shared TypeScript core and a `FileSystemAdapter` interface, instead of **Tauri v2**.

## Options Considered

- **Tauri v2 (desktop + Android)**: delivers smaller binaries and lower RAM usage with a single native base, but requires Rust (and Kotlin on mobile) for filesystem operations, file watching, permissions, and less mature mobile plugins, diverting effort from TypeScript and the sync engine.

## Consequences

- On desktop, access to Node.js (`fs`, reliable file watching, and local index) eliminates Rust code and complex permissions for arbitrary folders.
- On Android, Capacitor's mature ecosystem covers private storage, lifecycle, and debugging well when combined with the decision to keep **Notes** in the app sandbox ([ADR-0001](0001-markdown-files-as-source-of-truth.md)).
- The accepted trade-off is maintaining two thin platform shells and a larger desktop bundle (~100–150 MB) with higher memory usage compared to Tauri.
- The `FileSystemAdapter` abstraction allows testing the core and sync engine entirely in memory or Node without depending on the native shells.
