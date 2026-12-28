## Agent skills

### Issue tracker

Specs and tickets are tracked as GitHub issues via the `gh` CLI (`DevAntonioJorge/razorbill`). See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context (`GLOSSARY.md`, `docs/adr/`, and `docs/prd/` at the repo root, created lazily). See `docs/agents/domain.md`.

## Toolchain & Architecture

Read `CONSTRAINTS.md` before writing code. Do not weaken it to make a change pass.

- **Package manager & monorepo:** Bun (`bun@1.5.0`) + Vite+ (`vp`) configured in root `package.json` (`workspaces.catalog`) and `vite.config.ts` (see [ADR-0005](docs/adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md)).
- **Checks:** `bun run check` (`vp check`: format, lint, type-check), `bun run knip:check`, `bun run test` (Vitest), `bun run test:server` (`bun test apps/sync-server`), `bun run build:server`.
- **Zero-warning lint:** every rule is `error` or `off`. Suppressions must state why (`-- reason` or comment above).
- **Boundaries:** `packages/protocol` and `packages/core` must not import Node, Bun, Electron, Capacitor, React, or DOM/editor packages (enforced by `oxlint-plugin-razorbill`).
- **Effect-inspired conventions (no Effect runtime):** inject `FileSystemAdapter`, `MetaStore`, `SyncTransport`, and `Clock` explicitly; return `Result<T, E>` with `_tag`-discriminated errors; accept optional `AbortSignal` on async I/O and sync calls; validate external payloads with Zod schemas from `@razorbill/protocol`.
- **UI stack:** Tailwind CSS v4 (`@theme inline` mapped to `tokens.css`), `@base-ui/react`, CVA, `lucide-react`, and `zustand`. React Compiler is deferred to issue #3.
- **CI:** CI-only (`.github/workflows/ci.yml`), no automated code review bots in v1. Automated releases are deferred to issue #4.
