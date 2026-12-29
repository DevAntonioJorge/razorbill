# Spike Report: Raw D1 SQL vs Drizzle ORM on Cloudflare Workers (Issue #21)

> **Context:** [Issue #21 — Future spike: benchmark raw SQL vs Drizzle on Cloudflare D1 (sync-server)](https://github.com/DevAntonioJorge/razorbill/issues/21) · [ADR-0006](../adr/0006-cloudflare-workers-d1-sync-and-tag-releases.md) · [ADR-0005](../adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md)
> **Toolchain baseline:** `bun@1.5.0`, `node@26.15.1`, `typescript@7.1.2`, `zod@4.6.7`.
> **Packages tested (2026-12-29):** `wrangler@4.177.0`, `workerd@1.20261217.1`, `miniflare@5.20261217.1`, `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`, `@cloudflare/workers-types@5.20261225.1`.
> **Method:** Built a throwaway project outside the repo (`/tmp/razorbill-spike-21`) implementing the exact `razorbill` sync schema (`meta`, `users`, `devices`, `notes`, `revisions`, `idx_revisions_note_id`, `idx_revisions_user_rev`) and all 5 sync workloads against local `wrangler dev` / Miniflare D1 (`compatibility_date: "2026-12-01"`), plus a `node:crypto.scrypt` Worker under `nodejs_compat`. Compared **Raw D1 SQL** (`env.DB.prepare().bind()`, `env.DB.batch()`) vs **Drizzle ORM** (`drizzle-orm/d1`) on latency (1 cold + 60 warm runs for sync endpoints, 25 warm runs for auth, 520 seeded notes for `GET /v1/changes`), pure JS query-build CPU time (20,000 ops in Node 26.15.1), bundle size (`wrangler deploy --dry-run` raw and `--minify`, gzip level 6), password hashing CPU time, D1 atomicity, migrations, and DX. All local D1 measurements **exclude** real network and edge-to-primary D1 RTT.

---

## 1. Summary Table

| Criterion | Variant A: Raw D1 SQL | Variant B: Drizzle ORM (`drizzle-orm/d1`) |
| :--- | :--- | :--- |
| **Extra runtime dependencies** | **0** (built-in `D1Database` binding) | `+ drizzle-orm@0.45.4` (runtime) + `drizzle-kit@0.31.11` (dev) |
| **Bundle (unminified, raw / gzip)** | **810,403 B / 127,404 B** (`791.41 / 124.42 KiB`) | 989,497 B / 161,907 B (**+179,094 B / +34,503 B**, `+22.1% / +27.1%`) |
| **Bundle (minified, raw / gzip)** | **483,482 B / 102,625 B** (`472.15 / 100.22 KiB`) | 561,493 B / 123,146 B (**+78,011 B / +20,521 B**, `+16.1% / +20.0%`) |
| **Cold `POST /v1/auth/register`** | 29.90 ms wall (db `5.00 ms`, hash `11.00 ms`) | 27.21 ms wall (db `7.00 ms`, hash `11.00 ms`) |
| **`auth/me` token lookup (p50 / p95)** | 7.26 / 9.01 ms wall (`2.00 / 2.05 ms` worker) | 6.92 / 8.68 ms wall (`2.00 / 3.00 ms` worker) |
| **`PUT /v1/notes/:id` (p50 / p95)** | **8.33 / 10.07 ms** wall (`1.00 / 2.00 ms` db) | 8.67 / 10.90 ms wall (`1.00 / 2.00 ms` db; **+4.1% / +8.2%**) |
| **`DELETE /v1/notes/:id` (p50 / p95)** | **7.92 / 10.17 ms** wall (`1.00 / 1.00 ms` db) | 8.15 / 9.66 ms wall (`1.00 / 1.05 ms` db; **+2.9% / -5.0%**) |
| **`GET /v1/changes?limit=500` (p50 / p95)** | **17.13 / 21.07 ms** wall (**`3.00 / 5.00 ms` db**) | 19.15 / 30.54 ms wall (`4.00 / 7.00 ms` db; **+11.8% / +44.9%**) |
| **`POST /v1/auth/register` (p50 / p95)** | **17.95 / 19.96 ms** wall (db `2.00`, hash `11.00`) | 19.54 / 22.67 ms wall (db `2.00`, hash `12.00`; **+8.9%**) |
| **`POST /v1/auth/login` (p50 / p95)** | **18.16 / 30.26 ms** wall (db `2.00`, hash `11.00`) | 19.91 / 22.19 ms wall (db `2.00`, hash `12.00`; **+9.6%**) |
| **Pure JS query-build CPU (Node)** | **0.036–0.145 µs/op** (`< 0.001 ms/req`) | 17.04–68.43 µs/op (**389×–1,397× slower**, still `< 0.07 ms/req`) + `7.70 µs` init |
| **Atomic optimistic concurrency** | `env.DB.batch([...])` conditional SQL | `db.transaction()` **fails** (`Failed query: begin`); must drop to `env.DB.prepare` / `sql` + `batch()` |
| **Query type safety** | Manual row types + Zod at HTTP boundary | Strong table/column types for simple CRUD; lost on conditional `PUT`/`DELETE` raw SQL |
| **Migration ergonomics** | Hand-written `migrations/000N_*.sql` + Wrangler | `drizzle-kit generate` auto-diffs schema cleanly; Wrangler applies generated SQL directly |
| **LOC (Worker + schema + init SQL)** | 561 + 55 = **616 lines** | 523 + 62 + 54 = **639 lines** |

---

## 2. Recommendation

1. **Stay on Raw D1 SQL for `apps/sync-server` (no new runtime dependency).**
   - Razorbill's sync schema is **5 small, stable tables** and **~10 fixed SQL queries**. Every query is already written in [apps/sync-server/src/db.ts](../../apps/sync-server/src/db.ts), and **all Zod wire validation** already sits at the HTTP boundary in `@razorbill/protocol`.
   - The two most critical write paths (`PUT /v1/notes/:id` and `DELETE /v1/notes/:id`) **cannot use Drizzle's typed query builder** to express atomic conditional `INSERT ... SELECT ... WHERE` + correlated `MAX(rev)` upserts under D1's no-interactive-transaction model, so Drizzle ends up dropping back to raw `env.DB.prepare(...)` / `sql` templates anyway.
   - Raw SQL saves **78.0 KiB raw / 20.5 KiB gzip** minified (`16.1% / 20.0%`), avoids **+2.02 ms p50 / +9.47 ms p95** on `GET /v1/changes?limit=500` (from Drizzle's per-row mapping on 500-row batches), adds zero dependencies, and keeps query-build CPU time sub-microsecond.
   - **Re-evaluate Drizzle** only if the sync server grows past ~15 tables, dynamic filter queries, or multi-tenant relational joins where manual row-type drift becomes a real maintenance cost.
2. **Use hand-written numbered Wrangler SQL migrations (`migrations/000N_*.sql`) applied via `wrangler d1 migrations apply`.**
   - Unlike `drizzle-kit generate`, hand-written SQL avoids an extra dev dependency, keeps inline `UNIQUE` constraints and seed DML (e.g., `INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '2')`) in one file, and avoids maintaining `meta/*_snapshot.json` files for a 5-table schema.
   - Note: `drizzle-kit@0.31.11` did work cleanly with `typescript@7.1.2` and `bun@1.5.0` if Razorbill ever adopts it later.
3. **Password hashing on Workers Free (10 ms CPU cap): use Web Crypto `PBKDF2` (SHA-256) with explicit production budget validation — do *not* assume `node:crypto.scrypt` fits on Free.**
   - Both `PBKDF2` at **100,000 iterations** (`11.00 ms` local `workerd`) and default `node:crypto.scrypt` (`N=16384, r=8, p=1`: `29.00 ms` local `workerd`) **meet or exceed** the Workers Free 10 ms CPU budget on this dev CPU.
   - `PBKDF2` at **50,000 iterations** took `5.00 ms` (50% headroom) with zero `nodejs_compat` requirement. Because **production Cloudflare Workers enforces a hard 100,000-iteration cap** on native Web Crypto `PBKDF2` (even on Paid plans), **never deploy >100,000 iterations** with `crypto.subtle.deriveBits`, even though local `workerd@1.20261217.1` allowed 600,000.
   - **Recommended encoding:** store algorithm + parameters in the hash string (`pbkdf2-sha256$<iter>$<salt>$<hash>`) so iterations or algorithm (e.g., switching to WASM Argon2id or higher-cost `scrypt` on Workers Paid) can be upgraded transparently on login.
   - Keep **Device Token** auth on plain Web Crypto `SHA-256` (single fast hash; zero CPU pressure).

---

## 3. Detailed Findings

### 3.1 Bundle Size Breakdown (`wrangler deploy --dry-run`)

Measured with gzip level 6 across all emitted `.js` chunks:

| Variant | Unminified Raw (B) | Unminified Gzip (B) | Minified Raw (B) | Minified Gzip (B) | Notes |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `bare` (hello world) | 194 | 157 | 109 | 126 | Baseline Worker |
| `bare-nodejs` (`nodejs_compat`) | 194 | 157 | 109 | 126 | **0 B delta** from flag alone |
| `raw-nozod` (raw D1 `/health`) | 522 | 344 | 344 | 280 | Raw D1 binding overhead is negligible |
| `node-crypto` (`scrypt` + `nodejs_compat`) | 1,796 | 773 | 903 | 565 | Native `node:crypto` built into `workerd`; no polyfill bloat |
| `raw` (raw D1 + Zod 4.6.7 + Web Crypto) | **810,403** | **127,404** | **483,482** | **102,625** | `zod@4.6.7` accounts for ~99.9% of bundle |
| `raw-nodejs` (`raw` + `nodejs_compat`) | 810,403 | 127,404 | 483,482 | 102,625 | **0 B delta** vs `raw` |
| `drizzle` (Drizzle 0.45.4 + Zod 4.6.7 + Web Crypto) | 989,497 | 161,907 | 561,493 | 123,146 | **+78,011 B raw / +20,521 B gzip** minified vs `raw` |

> **Takeaway:** Both variants sit comfortably under the Workers Free upload limit (3 MiB compressed), and `nodejs_compat` adds **0 bytes** when only importing native modules like `node:crypto`. Notably, **`zod@4.6.7` itself is ~472 KiB raw / ~100 KiB gzip minified** — 5× larger than Drizzle's incremental cost. (This is relevant context for the separate [issue #22](https://github.com/DevAntonioJorge/razorbill/issues/22) evaluation.)

### 3.2 Endpoint Latency (Local `wrangler dev` / Miniflare D1)

All numbers below are from `wrangler dev --local` (1071.4 ms startup raw / 1091.9 ms drizzle). `wall` is client HTTP RTT to `127.0.0.1`; `db` / `auth` / `hash` are measured inside the Worker via `performance.now()`. **Production remote D1 will add real edge-to-primary network RTT**, which will dominate the 0–1 ms local SQL deltas.

| Workload (warm runs) | Variant | Wall p50 (ms) | Wall p95 (ms) | Wall min / max (ms) | Worker DB/Auth p50 / p95 (ms) | Δ p50 vs Raw |
| :--- | :--- | ---: | ---: | ---: | :--- | :--- |
| `GET /v1/auth/me` (n=60, token hash + lookup + `last_seen_at`) | Raw | 7.26 | 9.01 | 6.52 / 10.11 | auth `2.00 / 2.05` | — |
| `GET /v1/auth/me` | Drizzle | 6.92 | 8.68 | 6.14 / 9.55 | auth `2.00 / 3.00` | `-0.34 ms (-4.7%)` |
| `PUT /v1/notes/:id` (n=60, upsert + `baseRev` + rev append) | Raw | **8.33** | **10.07** | 7.42 / 21.04 | db `1.00 / 2.00`, auth `2.00 / 2.00` | — |
| `PUT /v1/notes/:id` | Drizzle | 8.67 | 10.90 | 7.53 / 11.36 | db `1.00 / 2.00`, auth `2.00 / 3.00` | `+0.34 ms (+4.1%)` |
| `DELETE /v1/notes/:id` (n=60, Tombstone + `baseRev` + rev append) | Raw | **7.92** | 10.17 | 6.59 / 16.31 | db `1.00 / 1.00` | — |
| `DELETE /v1/notes/:id` | Drizzle | 8.15 | 9.66 | 7.05 / 11.85 | db `1.00 / 1.05` | `+0.23 ms (+2.9%)` |
| `GET /v1/changes?since=0&limit=500` (n=60, 500 rows + cursor update) | Raw | **17.13** | **21.07** | 14.95 / 35.40 | db **`3.00 / 5.00`** | — |
| `GET /v1/changes?since=0&limit=500` | Drizzle | 19.15 | 30.54 | 17.07 / 48.81 | db `4.00 / 7.00` | **`+2.02 ms (+11.8%)`** |
| `POST /v1/auth/register` (n=25, PBKDF2 100k) | Raw | **17.95** | **19.96** | 16.88 / 27.17 | db `2.00 / 2.00`, hash `11.00 / 12.00` | — |
| `POST /v1/auth/register` (n=25, PBKDF2 100k) | Drizzle | 19.54 | 22.67 | 18.35 / 31.58 | db `2.00 / 4.00`, hash `12.00 / 13.00` | `+1.59 ms (+8.9%)` |
| `POST /v1/auth/login` (n=25, PBKDF2 100k) | Raw | **18.16** | 30.26 | 17.76 / 39.58 | db `2.00 / 3.00`, hash `11.00 / 21.80` | — |
| `POST /v1/auth/login` (n=25, PBKDF2 100k) | Drizzle | 19.91 | 22.19 | 18.22 / 30.33 | db `2.00 / 3.00`, hash `12.00 / 13.00` | `+1.75 ms (+9.6%)` |

> **Why `GET /v1/changes` shows the only clear gap:** Drizzle adds `+1.00 ms` p50 (`+2.00 ms` p95) inside the Worker on 500-row reads, consistent with its JS object-mapping layer over D1's returned rows. On 1-row reads/writes (`auth/me`, `PUT`, `DELETE`), raw SQL and Drizzle are within noise.

### 3.3 CPU / Query-Building Overhead & `workerd` Clock Accounting

- **Inside local `workerd`:** A probe running a 2M-iteration integer loop confirmed `performance.now()` and `Date.now()` **do** advance (`perfDeltaMs: 11`, `dateDeltaMs: 11`, integer 1 ms granularity), whereas **production Cloudflare Workers** freeze timers between I/O calls (Spectre mitigation). Single-query JS build time (`buildMs`) rounded to `0.00 ms` in both variants inside `workerd`.
- **High-resolution JS microbenchmark (20,000 ops, Node 26.15.1, stubbed `D1Database`):**

| Operation | Raw D1 SQL (µs/op) | Drizzle `.toSQL()` (µs/op) | Ratio |
| :--- | ---: | ---: | ---: |
| `authenticateToken` `SELECT` | **0.145** | 56.353 | **389×** |
| `GET /v1/changes` `SELECT` | **0.068** | 61.943 | **911×** |
| `UPDATE devices SET last_cursor = MAX(...)` | **0.036** | 17.041 | **473×** |
| `DELETE` tombstone `UPDATE` | **0.049** | 68.434 | **1,397×** |
| `drizzle(env.DB, { schema })` per-request init | — | 7.704 | — |

In **absolute terms**, Drizzle's query building costs `~0.02–0.07 ms` per query (`< 1%` of the 10 ms Workers Free CPU cap) — so CPU time alone is **not** a blocker for Drizzle on typical requests. The real costs are bundle size, 500-row hydration overhead, and dropping back to raw SQL for atomic writes.

### 3.4 Password Hashing Benchmark (Workers Free 10 ms CPU Cap)

Measured inside local `workerd@1.20261217.1` (10 warm runs per configuration; `hashMs` and `verifyMs` are p50 single-call durations inside the Worker):

#### Web Crypto `PBKDF2` (SHA-256, 256-bit key, 16-byte salt)

| Iterations | Wall p50 / p95 (ms) | `hashMs` p50 (ms) | `verifyMs` p50 (ms) | Local `workerd` | Production Workers |
| ---: | ---: | ---: | ---: | :--- | :--- |
| 10,000 | 8.07 / 8.35 | **1.00** | **1.00** | PASS | Allowed (weak) |
| 50,000 | 15.96 / 17.09 | **5.00** | **6.00** | PASS | Allowed (safe 10 ms margin) |
| 100,000 | 28.79 / 33.30 | **11.00** | **11.00** | PASS | **Max allowed API cap**; borderline/over 10 ms Free CPU |
| 150,000 | 37.40 / 39.12 | 16.00 | 16.00 | PASS | **Throws `NotSupportedError`** |
| 200,000 | 49.57 / 59.26 | 22.00 | 22.00 | PASS | **Throws `NotSupportedError`** |
| 310,000 | 90.95 / 159.26 | 38.50 | 41.50 | PASS | **Throws `NotSupportedError`** |
| 600,000 | 161.45 / 176.71 | 72.50 | 79.00 | PASS | **Throws `NotSupportedError`** |

> **Critical local-vs-production discrepancy:** Official Cloudflare docs confirm production Workers enforces a **hard 100,000-iteration ceiling** on native Web Crypto `PBKDF2` (`NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported`) on **both Free and Paid plans** because BoringSSL calls cannot be interrupted mid-flight. Local `workerd@1.20261217.1` did **not** enforce that cap.

#### `node:crypto.scrypt` under `nodejs_compat` (32-byte key, 16-byte salt)

| Parameters | Wall p50 / p95 (ms) | `hashMs` p50 (ms) | `verifyMs` p50 (ms) | Fits Workers Free 10 ms? |
| :--- | ---: | ---: | ---: | :--- |
| `N=4096, r=8, p=1` | 20.83 / 22.91 | **7.00** | **7.00** | Tight (70% of cap before Zod/JSON/routing) |
| `N=8192, r=8, p=1` | 36.32 / 37.45 | 15.00 | 14.00 | No (~1.5× over cap) |
| `N=16384, r=8, p=1` (Node default) | 68.32 / 92.20 | 29.00 | 30.00 | No (~2.9× over cap) |
| `N=32768, r=8, p=1` | 135.42 / 265.54 | 63.00 | 61.50 | No (~6.3× over cap) |

`node:crypto.scrypt` **does** run natively in `workerd@1.20261217.1` with `nodejs_compat` and **0 bytes** of JS polyfill overhead, making it viable on **Workers Paid** (higher CPU limits), but standard `N=16384` exceeds the Free tier's 10 ms CPU budget.

### 3.5 D1 Atomicity & Optimistic Concurrency Pattern

- **Interactive transactions fail in D1:** Calling `db.transaction(...)` on `drizzle-orm/d1` returned HTTP `500` with:
  ```text
  Error: Failed query: begin
  params:
  ```
  Cloudflare D1 forbids explicit `BEGIN`, `COMMIT`, `ROLLBACK`, and `SAVEPOINT`. Only `env.DB.batch([...])` executes multiple statements inside a single atomic SQLite transaction (and counts as **1 query / subrequest** against Workers invocation limits).
- **Atomic `PUT /v1/notes/:id` pattern tested (`env.DB.batch`):**
  1. Conditional `INSERT INTO revisions (...) SELECT ... WHERE ((?9 = 0 AND NOT EXISTS (...)) OR EXISTS (... AND current_rev = ?9)) RETURNING rev;`
  2. Conditional `INSERT INTO notes (...) SELECT ..., r.rev, ... FROM revisions r WHERE r.user_id = ?1 AND r.note_id = ?2 AND r.rev > ?9 AND r.rev = (SELECT MAX(rev) FROM revisions ...) AND ((?9 = 0 AND NOT EXISTS (...)) OR EXISTS (... AND current_rev = ?9)) ON CONFLICT(user_id, note_id) DO UPDATE SET ... WHERE notes.current_rev = ?9;`
  - If Statement 1 returns no row, run one `SELECT` to return `409 Conflict` with the current note state.
- **Atomic `DELETE /v1/notes/:id` pattern tested (`env.DB.batch`):**
  1. Conditional `INSERT INTO revisions (...) SELECT ... FROM notes WHERE user_id = ?1 AND note_id = ?2 AND current_rev = ?5 RETURNING rev;`
  2. Conditional `UPDATE notes SET current_rev = (SELECT MAX(rev) FROM revisions ...), deleted = 1, ... WHERE user_id = ?1 AND note_id = ?2 AND current_rev = ?5;`
  - If Statement 1 returns no row, one `SELECT` distinguishes `404 not_found` vs `409 conflict`.
- **Empirical verification (identical on both Raw SQL and Drizzle variants):**
  - Concurrent `Promise.all` race of two `PUT baseRev=0` requests on `race-note`: statuses **`[200, 409]`**, DB revision count = **`1`** (zero orphaned revisions).
  - Stale `DELETE` on `del-0`: status **`409` (`conflict: true`)**, DB revision count = **`2`** (create + tombstone only).
  - Missing `DELETE` on `does-not-exist`: status **`404`**.
  - Hot sequential updates on `bench-hot-note`: DB revision count = **`65`** (5 warmup + 60 measured).

### 3.6 Migrations, Type Safety & Testability

- **Initial migration (`drizzle-kit generate` vs hand-written SQL):**
  - `drizzle-kit@0.31.11` emitted valid SQLite DDL (`0000_dazzling_dagger.sql`, 54 lines, using `--> statement-breakpoint`) that `wrangler d1 migrations apply --local` executed cleanly (10 commands). It converts inline `UNIQUE` to `CREATE UNIQUE INDEX`, omits seed DML (`meta.schema_version`), and generates `meta/0000_snapshot.json` + `_journal.json`.
  - Hand-written `migrations-raw/0001_init.sql` (55 lines) applied in 9 commands including the `INSERT OR IGNORE INTO meta` seed row, with zero snapshot metadata.
- **Incremental migration:** Adding a nullable `tags` column to `notes` in `schema-drizzle.ts` generated a clean one-line `0001_naive_katie_power.sql`: `ALTER TABLE \`notes\` ADD \`tags\` text;`.
- **Type safety (`tsc --strict`, TypeScript 7.1.2):** Both `worker-raw.ts` and `worker-drizzle.ts` type-checked with **0 errors** against `@cloudflare/workers-types@5.20261225.1`. (Minor gotcha: `crypto.subtle.deriveBits` requires `Uint8Array<ArrayBuffer>` instead of `Uint8Array<ArrayBufferLike>` under TS 7.1.2 strict mode.) Drizzle gives stronger compile-time column checks for simple `SELECT`/`INSERT`/`UPDATE` queries, but drops down to untyped `env.DB.prepare` / `sql` templates for the atomic `PUT` and `DELETE` batch statements.
- **Testability:** In both variants, keeping SQL behind an async `SyncDatabase` / repository port (matching [ADR-0005](../adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md)'s explicit adapter convention) lets tests run against a thin `bun:sqlite` or Miniflare/Vitest D1 adapter without coupling HTTP handlers to either driver.

### 3.7 Primary Sources

- Cloudflare D1 Batch & Transactions docs ([developers.cloudflare.com/d1/worker-api/d1-database](https://developers.cloudflare.com/d1/worker-api/d1-database/))
- Cloudflare Workers Limits — CPU time & Free/Paid tiers ([developers.cloudflare.com/workers/platform/limits](https://developers.cloudflare.com/workers/platform/limits/))
- Cloudflare Workers Web Crypto API & PBKDF2 100k iteration cap ([developers.cloudflare.com/workers/runtime-apis/web-crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/))
- Local empirical runs in `/tmp/razorbill-spike-21` (`wrangler@4.177.0`, `workerd@1.20261217.1`, `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`, `zod@4.6.7`, `bun@1.5.0`, `node@26.15.1`)

---

## 4. Open / Follow-up Validation

- **Remote Cloudflare edge & D1 latency:** Local `wrangler dev` D1 runs in-process over local SQLite and excludes edge-to-primary RTT, cold isolate startup, and D1 write serialization across concurrent edge colos. Re-measure `PUT`, `DELETE`, and `GET /v1/changes?limit=500` against a staging D1 database once `apps/sync-server` is deployed (issue #4).
- **Production Workers CPU accounting for `PBKDF2` / `scrypt`:** Measure actual `cpuTime` in Cloudflare Workers logs/tail for `PBKDF2` at 50k vs 100k iterations and `node:crypto.scrypt` (`N=4096`) on production hardware to verify whether Free-tier 10 ms CPU reliably holds during `/v1/auth/register` and `/v1/auth/login` (and whether Workers Paid or WASM Argon2id is preferable for stronger KDF parameters).
- **`zod@4.6.7` bundle size:** `zod` contributed ~472 KiB raw / ~100 KiB gzip minified. Keep this in mind during [issue #22](https://github.com/DevAntonioJorge/razorbill/issues/22) when evaluating Hono/tRPC/Better Auth or `zod/v4-mini`.
