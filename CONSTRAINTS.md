# Constraints

Last reviewed: 2026-12-28 by @DevAntonioJorge

## Floor (always enforced, no setup required)

- No new suppression comments: `@ts-ignore`, `@ts-nocheck`, `oxlint-disable`, `eslint-disable`, `biome-ignore`, `istanbul ignore`, `nosemgrep`, `gitleaks:allow`, `Stryker disable` (unless routed through an exception below; repo lint also requires `-- reason` on any existing suppression)
- No unimplemented stubs: `throw new Error("Not implemented")`, empty `catch {}`, new `TODO` stubs
- No skipped, focused, or deleted tests: `.skip`, `.only`, `.todo`, `xit(`, `xdescribe(`, deleted test files, or stripped `expect`/`assert` statements
- No secrets in source (reported with `--redact`; never print matched values)
- This file does not get weakened to make a change pass

## Enforced with numbers

| Dimension               | Rule                                                                                         | Checked by                                                                              | Runs at                  |
| ----------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------ |
| Floor                   | Zero floor violations vs base ref                                                            | `bun run check:floor` (`scripts/floor-guard.mjs`)                                       | task end, CI             |
| Format, lint & types    | Zero format diffs, warnings, lint errors, or type errors                                     | `bun run check` (`vp check`)                                                            | every edit, task end, CI |
| Architecture boundaries | Zero Node/Bun/Electron/Capacitor/React/DOM imports in `packages/protocol` or `packages/core` | `bun run check` (`oxlint-plugin-razorbill`)                                             | every edit, task end, CI |
| Dead code               | Zero unused files, exports, or dependencies                                                  | `bun run knip:check` (`knip`)                                                           | task end, CI             |
| Secrets (external)      | Zero secret findings                                                                         | `bun run check:secrets` (`gitleaks dir . --redact --no-banner`)                         | every edit, task end, CI |
| Dependencies (external) | Zero `HIGH` or `CRITICAL` vulnerabilities (CVSS >= 7.0)                                      | `bun run check:deps` (`scripts/osv-gate.mjs` over `osv-scanner`)                        | task end, CI             |
| Coverage (new code)     | Changed lines >= 80% covered                                                                 | `bun run check:coverage` (`vp test run --coverage` + `scripts/check-diff-coverage.mjs`) | task end, CI             |
| Package tests           | 100% passing (`retry: 0`)                                                                    | `bun run test` (`vp test run`)                                                          | task end, CI             |
| Server tests            | 100% passing                                                                                 | `bun run test:server` (`bun test apps/sync-server`)                                     | task end, CI             |
| Server build            | Single `linux-x64` binary compiles cleanly                                                   | `bun run build:server`                                                                  | CI                       |

### Timing budget

- Fast edit loop (`check:fast`: `vp check` + `gitleaks`): **< 5s**
- End-of-task verification (`check:task`): **<= 90s** (block always on failure)
- CI (`check:full` + `build:server`): unlimited

## Measured, not yet enforced

| Metric                                            | Today                          | Direction                      |
| ------------------------------------------------- | ------------------------------ | ------------------------------ |
| Project line coverage (`packages/*` + app shells) | 100.0% (18/18 lines)           | must not fall (0.5% tolerance) |
| Sync server binary size (`linux-x64`)             | 161,319,440 bytes (~153.8 MiB) | must not grow                  |

Accessibility (`axe-core`) and frontend bundle budgets (`size-limit`) are deferred until `packages/ui` and `packages/editor` have runnable screens/bundles (issues #9, #12, #13).

## Exceptions

| ID  | Rule | Path | Reason | Owner | Expires |
| --- | ---- | ---- | ------ | ----- | ------- |
