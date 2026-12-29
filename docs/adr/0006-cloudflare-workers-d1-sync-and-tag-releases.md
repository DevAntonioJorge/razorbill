# Cloudflare Workers + D1 via Wrangler and tag-based draft releases

To eliminate managing a persistent-disk server and a ~154 MiB self-hosted binary while keeping the deployment toolchain lean, we decided to migrate `apps/sync-server` to **Cloudflare Workers + D1** managed with **Wrangler**, and to publish releases from manual `v*` Git tags as **draft** GitHub Releases containing the **Windows NSIS installer** and a **signed Android APK** (with `apps/web` excluded for now). Because `DevAntonioJorge/razorbill` is now public, GitHub Actions minutes on standard runners are free and future in-app updaters can fetch releases directly without tokens or proxies.

This decision supersedes the former self-hosted Bun single-binary decision (previously recorded in ADR-0004; preserved in git history).

## Options Considered

- **Self-hosted Bun single binary with `bun:sqlite` (former ADR-0004)**: zero cloud vendor dependency and single-file SQLite backups, but requires a persistent-disk host (VPS/Fly/Railway) and publishing a ~154 MiB binary on every release.
- **Vercel / Prisma Compute**: rejected for the current SQLite design because neither provides a persistent local filesystem for `bun:sqlite`.
- **Alchemy v2 (`2.0.0-beta.88`) + Effect v4**: evaluated via a Better-T-Stack scaffold; clean TypeScript IaC and automatic web-to-server URL wiring, but still beta, adds `effect` runtime dependencies (contrasting with [ADR-0005](0005-toolchain-vite-plus-bun-and-architecture-conventions.md)), and targets `typescript@^6.0.3` while this repo uses `7.1.2`.
- **Durable Objects (SQLite)**: strong fit for future WebSocket push and per-**Vault** serialization, kept as a future option if real-time sync is needed; D1 fits the current REST pull/push API more directly.
- **`release-please` / Changesets**: rejected for now in favor of manual `v*` tags + GitHub auto-generated release notes to avoid extra PR churn and `GITHUB_TOKEN`/PAT workflow plumbing.
- **macOS and Linux desktop builds**: macOS is dropped (not a target platform); Linux `x64` (`AppImage`) may be added later.
- **Direct release publish / `github.run_number` `versionCode`**: draft releases allow verifying the signed release APK (especially with R8 `minifyEnabled true`) before publishing, and deriving `versionCode` from SemVer (`major * 10000 + minor * 100 + patch`) stays deterministic across workflow renames.

## Consequences

- `apps/sync-server` must be adapted away from `bun:sqlite`, `Bun.CryptoHasher`/`Buffer`, and `Bun.password` (`argon2id`) for Cloudflare Workers (`workerd`), accounting for the Workers Free **10 ms CPU cap** per request during `/v1/auth/register` and `/v1/auth/login` (e.g., `PBKDF2` or `node:crypto.scrypt` under `nodejs_compat`).
- Deploying the sync server happens via `wrangler deploy` on `v*` tags instead of publishing a compiled `linux-x64` binary.
- Android release signing requires GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) plus an offline backup of the `.jks` keystore; `*.jks`, `*.keystore`, and `*.p12` must be gitignored.
- Cloudflare deploy requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets.
- `docs/adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md` and `AGENTS.md` will be updated when `.github/workflows/release.yml` is implemented (tracked in [issue #4](https://github.com/DevAntonioJorge/razorbill/issues/4)).
- Deferred evaluations:
  - Raw D1 SQL vs Drizzle ORM benchmark ([issue #21](https://github.com/DevAntonioJorge/razorbill/issues/21)).
  - Hono, tRPC, and Better Auth vs the current `server.ts` + Zod + **Device Token** stack ([issue #22](https://github.com/DevAntonioJorge/razorbill/issues/22)).
