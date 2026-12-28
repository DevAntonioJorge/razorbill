# Vite+ with Bun monorepo, UI stack, and Effect-inspired conventions

To keep the repository fast, strict, and low-overhead for a single-user v1 without adopting heavy runtime frameworks, we standardize on **Vite+ (`vp`)** with **Bun** as the package manager, a T3 Code–inspired **React + Tailwind v4** UI stack, **Zod** schemas in `@razorbill/protocol`, and **Effect-inspired architecture patterns** (without the Effect runtime).

## Decisions

1. **Monorepo & unified toolchain (`Vite+` + `Bun`):**
   - Root `package.json` defines `workspaces` and `catalog` (Bun native catalog support; no `pnpm-workspace.yaml`).
   - Single root `vite.config.ts` centralizes formatting (`oxfmt`), linting (`oxlint` with type-aware checking), git staged checks (`.vite-hooks/pre-commit` → `vp staged`), and package tests (`vitest`).
   - `apps/sync-server` runs tests with `bun test` (native `bun:sqlite` support) and builds the single `linux-x64` binary via `bun build --compile`.
   - Zero-warning lint policy: every rule is either `error` or `off`, enforced alongside `reportUnusedDisableDirectives: "error"` and `knip`.
   - Custom `oxlint-plugin-razorbill` enforces a lean set of invariants: package boundaries (`packages/protocol`, `packages/core`), suppression reasons, justified React effect hooks, and deterministic test rules.

2. **UI stack (`packages/ui`):**
   - **Tailwind CSS v4** (`@tailwindcss/vite`) with `@theme inline` mapped to the Doop design tokens (`tokens.css`) to preserve dynamic `light-dark()` and `[data-theme]` switching.
   - **`@base-ui/react`** primitives, **`class-variance-authority`** (CVA) variants, **`lucide-react`** icons, and **`zustand`** for client state.
   - **React Compiler** is intentionally deferred to a post-stabilization spike ([issue #3](https://github.com/DevAntonioJorge/razorbill/issues/3)) to validate CodeMirror 6 and Android WebView compatibility.

3. **Validation (`Zod` in `@razorbill/protocol`):**
   - `packages/protocol` is the single source of truth for wire schemas, normalized relative `.md` paths, `encoding` envelopes, and TypeScript types inferred from Zod.

4. **Effect-inspired patterns without the Effect runtime:**
   - **Explicit adapters:** inject `FileSystemAdapter`, `MetaStore`, `SyncTransport`, and `Clock` as parameters — no hidden singletons inside `packages/core`.
   - **Discriminated errors:** return `Result<T, E>` with `_tag`-discriminated errors across domain and transport boundaries so HTTP handlers stay thin.
   - **Standard cancellation:** accept optional `AbortSignal` on async I/O and sync transport methods.
   - **Single schema boundary:** validate external inputs/outputs exclusively through `@razorbill/protocol`.

5. **CI-only scope for v1:**
   - GitHub Actions runs only CI checks (`.github/workflows/ci.yml`: `check`, `test`, `build-server`, and the `CI` aggregator job).
   - No automated code review bots in v1.
   - Automated release pipelines (Bun binary, Electron, signed Android APK) are deferred post-v1 ([issue #4](https://github.com/DevAntonioJorge/razorbill/issues/4)).

## Options Considered

- **pnpm + separate Prettier/ESLint/Turborepo configs**: more moving parts and slower feedback than a single `vite.config.ts` with Bun.
- **Full `effect` + `@effect/tsgo` adoption**: great for complex long-lived process orchestration, but adds a forked compiler, dozens of lint rules, and React boundary friction that v1 does not need.
- **CSS Modules + manual type guards**: viable, but diverges from the T3 Code patterns and duplicates runtime/type definitions.

## Consequences

- `docs/spec/razorbill-v1.md` is updated to reflect `Bun + Vite+` instead of `pnpm`.
- `packages/core` and `packages/protocol` stay portable across Electron, Capacitor WebView, and Bun without Node/DOM imports.
- Adopting full `effect` later remains straightforward because ports, errors, cancellation, and schemas already sit at explicit boundaries.
