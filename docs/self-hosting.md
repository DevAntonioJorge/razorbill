# Self-Hosting the Razorbill Sync Server

This guide covers building, configuring, securing, and operating the single-user `razorbill-sync` server (`apps/sync-server`) for syncing a **Vault** across **Devices**.

> **Scope note (v1):** The sync server is single-user, stores plain Markdown **Notes** (`encoding: "plain"`), does not terminate TLS itself, and does not compact `revisions` history in v1.

## 1. Prerequisites and Compilation

Install [Bun](https://bun.sh) (`bun@1.5.0`, matching `package.json`) and compile the single `linux-x64` executable:

```bash
# From the repository root
bun run build:server
```

This runs:

```bash
bun build --compile --target=bun-linux-x64 src/index.ts --outfile razorbill-sync
```

The resulting standalone binary is written to `apps/sync-server/razorbill-sync` (~154 MiB). Copy it to your target Linux host (for example `/usr/local/bin/razorbill-sync`) and make sure it is executable (`chmod +x /usr/local/bin/razorbill-sync`).

> **glibc warning for containers:** The default `bun-linux-x64` compiled binary dynamically links `glibc` (`/lib64/ld-linux-x86-64.so.2`). Use a Debian slim base (`debian:bookworm-slim`) or `gcr.io/distroless/cc-debian12`. Do **not** run it on Alpine Linux unless you explicitly build and validate a `musl` target.

## 2. Environment Variables

Both `serve` and the `token:*` CLI commands read `RAZORBILL_DB`. The HTTP listener reads `RAZORBILL_HOST` and `RAZORBILL_PORT`.

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `RAZORBILL_DB` | `./razorbill-sync.db` | Path to the SQLite database file (parent directories are created automatically). |
| `RAZORBILL_HOST` | `127.0.0.1` | Bind host for the HTTP server. Keep `127.0.0.1` when behind a local reverse proxy; use `0.0.0.0` inside containers. |
| `RAZORBILL_PORT` | `8787` | TCP port for the HTTP server (`0`–`65535`). |

Start the server:

```bash
RAZORBILL_DB=/var/lib/razorbill/sync.db \
RAZORBILL_HOST=127.0.0.1 \
RAZORBILL_PORT=8787 \
razorbill-sync serve
```

When ready, it prints a single startup line:

```text
razorbill-sync listening on http://127.0.0.1:8787 (db=/var/lib/razorbill/sync.db, journal=wal)
```

## 3. Device Token Lifecycle

The same binary manages per-**Device** authentication credentials. Only the SHA-256 hash (`token_hash`) and display prefix (`tokenPrefix`) are stored in SQLite; the raw **Device Token** is printed **once** at creation time.

Set `RAZORBILL_DB` to the same database path used by `serve`:

```bash
export RAZORBILL_DB=/var/lib/razorbill/sync.db

# Create a Device Token (raw token is displayed only once)
razorbill-sync token:create "Work Laptop"
# Output:
# Device token created (shown once):
# id: <device-uuid>
# label: Work Laptop
# tokenPrefix: rzb_xxxxxxxx
# token: rzb_...

# List registered Devices (id, label, tokenPrefix, lastCursor, timestamps, revokedAt)
razorbill-sync token:list

# Immediately revoke a lost or retired Device (subsequent requests return 401)
razorbill-sync token:revoke <device-uuid>
```

Revocation takes effect on the next HTTP request without restarting the server, and revoking one **Device** does not affect other **Devices**.

## 4. Deployment Examples

### Minimal Dockerfile (`glibc` base)

```dockerfile
FROM debian:bookworm-slim

RUN useradd --system --uid 10001 --home /data razorbill \
  && mkdir -p /data \
  && chown razorbill:razorbill /data

COPY apps/sync-server/razorbill-sync /usr/local/bin/razorbill-sync

ENV RAZORBILL_DB=/data/sync.db \
    RAZORBILL_HOST=0.0.0.0 \
    RAZORBILL_PORT=8787

VOLUME ["/data"]
EXPOSE 8787
USER razorbill

CMD ["/usr/local/bin/razorbill-sync", "serve"]
```

You can also use `gcr.io/distroless/cc-debian12` if you prefer a minimal runtime image (note that `token:*` commands are then run by overriding the entrypoint or mounting the data volume from a utility container).

### systemd unit

```ini
[Unit]
Description=Razorbill Sync Server
After=network.target

[Service]
Type=simple
User=razorbill
Group=razorbill
Environment=RAZORBILL_DB=/var/lib/razorbill/sync.db
Environment=RAZORBILL_HOST=127.0.0.1
Environment=RAZORBILL_PORT=8787
ExecStart=/usr/local/bin/razorbill-sync serve
Restart=on-failure
RestartSec=5
TimeoutStopSec=15
KillSignal=SIGTERM

[Install]
WantedBy=multi-user.target
```

Ensure `/var/lib/razorbill` exists and is writable by the `razorbill` user.

## 5. Reverse Proxy TLS Setup

`razorbill-sync` serves plain HTTP only. Always terminate HTTPS/TLS in front of it so **Device Tokens** and **Note** contents are encrypted in transit.

### Caddy

```caddyfile
sync.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

### Nginx

```nginx
server {
  listen 443 ssl http2;
  server_name sync.example.com;

  ssl_certificate     /etc/letsencrypt/live/sync.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/sync.example.com/privkey.pem;

  client_max_body_size 10m;

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

### Cloudflare Tunnel

Point a published application route (for example `sync.example.com`) at `http://127.0.0.1:8787` in your `cloudflared` configuration:

```yaml
ingress:
  - hostname: sync.example.com
    service: http://127.0.0.1:8787
  - service: http_status:404
```

## 6. Health Check and Graceful Shutdown

### Health check

`GET /health` requires no authentication and verifies that SQLite is running in WAL mode:

```bash
curl -fsS http://127.0.0.1:8787/health
```

Expected response (`200 OK`):

```json
{
  "ok": true,
  "runtime": "bun/1.5.0",
  "journalMode": "wal"
}
```

All `/v1/*` endpoints require `Authorization: Bearer <token>`.

### Graceful shutdown

Send `SIGINT` or `SIGTERM` to stop the server cleanly. On signal receipt, `razorbill-sync`:

1. Stops accepting new HTTP requests and closes the server.
2. Runs `PRAGMA wal_checkpoint(TRUNCATE);` to flush and truncate the WAL file into the main database file.
3. Closes the SQLite database connection and exits with status `0`.

## 7. SQLite WAL Backups and `revisions` Growth

The database runs in WAL mode (`PRAGMA journal_mode = WAL; synchronous = NORMAL; foreign_keys = ON; busy_timeout = 3000;`). Do **not** copy only the `.db` file while the server is actively writing — you could miss uncheckpointed WAL pages.

Choose one of two safe backup methods:

1. **Online backup (no downtime):**
   ```bash
   sqlite3 "$RAZORBILL_DB" ".backup '/path/to/backup.db'"
   ```
2. **Offline file copy:** stop the service with `SIGTERM` (which checkpoints and truncates the WAL), verify the process has exited, then copy `$RAZORBILL_DB` to backup storage and restart.

### `revisions` history growth (v1 limitation)

Every accepted write and **Tombstone** appends an immutable row to the `revisions` table. In v1, there is **no automatic compaction or pruning** of historical **Revisions**. For personal single-user **Vaults** this is typically small, but monitor database file size over time and plan offline archival/backups accordingly until a compaction command is introduced in a future version.
