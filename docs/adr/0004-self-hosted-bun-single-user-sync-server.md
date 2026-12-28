# Self-hosted Bun server, single-user, and no E2E in v1

To ensure reliable synchronization between desktop and Android even when devices are not online at the same time — and to keep the project end-to-end TypeScript with simple deployment — we decided to build a custom server in **Bun** (targeting single-binary compilation for self-hosting), **single-user** with revocable **Device Tokens**, and **without E2E** in v1 (relying on HTTPS/TLS and authentication).

## Options Considered

- **BYO Storage (S3/R2, WebDAV, or Git)**: eliminates server code, but imposes more fragile concurrency (no simple transactional ordering or real-time push) and complicates garbage collection and **Tombstone** maintenance.
- **Peer-to-peer (LAN / WebRTC)**: avoids central infrastructure, but hurts daily use between a closed desktop and an Android phone on the go by requiring both to be online and dealing with mobile NAT.
- **Multi-user with accounts**: adds sign-up, sessions, user isolation, and rate limiting before the product even serves personal use.
- **End-to-end encryption (E2E) from v1**: protects content even on untrusted hosting, but requires master key/recovery management and an immediate decision on path/filename encryption, with risk of irreversible data loss.

## Consequences

- **Device Token** authentication allows revoking a lost **Device** individually and tracking the sync cursor per device.
- Because v1 does not support attachments or E2E, the server stays lean (only Markdown text, **Revisions**, cursor, **Tombstones**, and tokens) and easy to debug.
- The viability of the Bun-compiled binary (including the embedded database and Linux hosting architecture) must be validated early during implementation.
