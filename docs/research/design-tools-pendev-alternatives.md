# Research: pen.dev Alternatives and Setup (Issue #2)

> **Context:** [Issue #2 — UI/UX Design and Design System](https://github.com/DevAntonioJorge/razorbill/issues/2) · [PRD razorbill v1](../prd/razorbill-v1.md) · [Technical Spec razorbill v1](../spec/razorbill-v1.md)
> **Goal:** Compare **pen.dev** (formerly Pencil) with alternatives for designing the design system, desktop (Electron) and Android (Capacitor) flows, and CSS/React/CodeMirror 6 tokens for `razorbill` v1, prioritizing zero cost, Linux support, MCP integration with coding agents, and clean token export.
> **Note:** Pricing, tier limits, and commands reflect public documentation consulted in December 2026; always verify on the official page before adopting.

---

## 1. Comparison Summary

| Tool | License / Cost | Linux | MCP for agents | Format / Export | Best for |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **pen.dev** *(reference)* | Freemium: Free ($0, **5 agent-days/month**; unlimited MCP on active days); Pro $16/mo annual ($20 monthly) | AppImage, `tar.gz`, AUR (`pen-dev-bin`), VS Code/Cursor extension | Native (`Settings → MCP` / `@pen.dev/mcp-server`) | `.pen` (Git-versionable JSON) | Keeping the `.pen` format with only a few agent-days per month |
| **OpenPencil** (`open-pencil/open-pencil`) | **Open source (MIT)** (cloud server Apache 2.0) | Tauri v2 desktop (requires WebKitGTK 2.40+); build via Bun | Native (`@open-pencil/mcp`, stdio, 100+ tools) | Reads/writes **`.pen`**, `.fig`, `.sketch`; token extraction | Best local, **100% open-source** `.pen`-compatible replacement |
| **Doop** (`doop-design/doop`) | **Open source (AGPL-3.0)**; free self-hosted (Docker/Bun) and cloud beta | Web + Linux desktop + VS Code/Cursor extension | Native (`https://doop.design/mcp` or local `/mcp`, Streamable HTTP + OAuth) | Frames in **real HTML/CSS** + tokens in CSS vars, Tailwind, and Markdown | Best **web/HTML-first** workflow with tokens ready for `packages/ui` (React) |
| **Penpot** (`penpot/penpot`) | **Open source (MPL-2.0)**; 100% free self-hosted or Free Cloud (`design.penpot.app`) | Web (Cloud or Docker Compose) | Official (`@penpot/mcp`, HTTP/SSE + WebSocket plugin) | **Native W3C DTCG JSON** (convert to CSS vars via Style Dictionary / CLI) | Best for a **classic/vector** design system and unlimited W3C-standard tokens |
| **Paper** (`paper.design`) | Freemium: Free ($0, **100 MCP calls/week**); Pro $16/mo annual ($20 monthly) | Linux desktop app | Local (requires Paper Desktop open) | HTML/CSS canvas | Proprietary alternative similar to Doop, but with a low weekly Free quota |
| **Figma + Figma MCP** | Freemium: Free/View (**20 MCP reads/month**); paid Dev seat (200/day Pro/Org) | Web / community | Official (`https://mcp.figma.com/mcp`) | Variables, Dev Mode, Code Connect | Collaborating with designers already using Figma; weak solo on the Free plan |
| **Google Stitch** (`stitch.withgoogle.com`) | Free (own API key in Stitch Settings) | Web | Remote (`https://stitch.googleapis.com/mcp` or `npx stitch-mcp`) | AI-generated HTML/UI ("Design DNA") | Fast prompt-based initial drafts/screens straight to React |
| **Code-first (no external canvas)** | Free (in this repo) | Native (Vite/React) | N/A (agent edits code + `DESIGN.md` directly) | `tokens.css` (`light-dark()`) + React components + real CM6 | Lowest friction and **zero divergence** from CodeMirror 6 and Android IME |

---

## 2. Details and Setup for Each Option

### 2.1 pen.dev (reference)
- **Sources:** `https://pen.dev` · docs at `docs.pencil.dev` / `docs.pen.dev` · packages `@pen.dev/cli` and `@pen.dev/mcp-server`.
- **Free limitations:** 5 *agent-days*/month and 25 image/SVG generations per month; local `.pen` file usage and MCP calls on active days are free.
- **Linux installation:**
  - AppImage (`chmod +x Pen-linux-x86_64.AppImage && ./Pen-linux-x86_64.AppImage`) or official `tar.gz`;
  - On Arch Linux (AUR): `yay -S pen-dev-bin`;
  - `pen.dev` extension in VS Code / Cursor / Open VSX;
  - Optional CLI (Node.js >= 22.19):
    ```bash
    npm install -g @pen.dev/cli
    pen login
    ```
- **MCP setup:**
  - Automatic: open the desktop app or extension with a `.pen` file open → **Settings → MCP** and enable your agent (Claude Code, Codex, Gemini CLI, etc.).
  - Manual (JSON):
    ```json
    {
      "mcpServers": {
        "pencil": {
          "command": "npx",
          "args": ["-y", "@pen.dev/mcp-server"]
        }
      }
    }
    ```
  - *Note:* the desktop app or extension must remain open with the `.pen` file active.

---

### 2.2 OpenPencil (`open-pencil/open-pencil`) — open-source local replacement
- **Sources:** `https://github.com/open-pencil/open-pencil` · package `@open-pencil/mcp` · `@open-pencil/cli`.
- **Why it stands out:** MIT, local-first, built with **Tauri v2 + Bun** (no Electron), reads/writes **`.pen`**, `.fig`, and `.sketch`, and ships an MCP server with 100+ tools (layer creation, auto-layout, tokens, XPath query, and lint) with **no agent-day quota**.
- **Installation:**
  - GitHub releases: `https://github.com/open-pencil/open-pencil/releases` (on Linux, requires **WebKitGTK 2.40+**; alternatively via Homebrew cask `brew install --cask openpencil` or running from source with Bun: `bun install && bun run tauri dev`).
  - MCP (via `npx` or global):
    ```bash
    npm install -g @open-pencil/mcp
    # or on demand via npx / bun x
    ```
- **MCP setup (`stdio`):**
  ```json
  {
    "mcpServers": {
      "openpencil": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@open-pencil/mcp", "stdio"]
      }
    }
  }
  ```
  *(With Bun: `"command": "bun", "args": ["x", "@open-pencil/mcp", "stdio"]`.)*
- **Requirement:** the OpenPencil desktop app must be running locally with the document open.

---

### 2.3 Doop (`doop-design/doop`) — best HTML/CSS + React workflow
- **Sources:** `https://github.com/doop-design/doop` · `https://doop.design` · MCP endpoint `https://doop.design/mcp`.
- **Why it stands out:** open source (**AGPL-3.0**), free self-hosted and during the cloud beta. Every canvas frame is **real HTML/CSS** in a sandboxed iframe, and the design tokens panel exports directly to **CSS variables, Tailwind, and Markdown** — a natural fit for `packages/ui` (React) and already built on **Bun** (same runtime as `razorbill`'s `apps/sync-server`).
- **Option A — Cloud (no infrastructure to run):**
  - Claude Code:
    ```bash
    claude mcp add --transport http doop https://doop.design/mcp
    ```
    Then run `/mcp` in the client to complete OAuth authentication.
  - Other MCP clients supporting Streamable HTTP: point to `https://doop.design/mcp`.
- **Option B — Local self-host (Docker Compose):**
  ```bash
  git clone https://github.com/doop-design/doop.git
  cd doop
  docker compose up
  ```
  Starts app + Postgres (port `4400`); point MCP to the local `/mcp` endpoint.
- **Option C — Local dev (Bun, embedded pglite without Docker):**
  ```bash
  bun install
  bun run dev
  ```
  Web on `http://localhost:4300` and API/MCP on `http://localhost:4400`.

---

### 2.4 Penpot (`penpot/penpot`) — best for a classic design system and W3C tokens
- **Sources:** `https://penpot.app` · `https://design.penpot.app` · `https://github.com/penpot/penpot` · `@penpot/mcp`.
- **Why it stands out:** open source (**MPL-2.0**), free on Cloud (Free plan with full features for small teams) and 100% free self-hosted. Has **native** support for **Design Tokens in the W3C DTCG JSON standard** (including light/dark themes), which can be converted into CSS variables for `packages/ui` and `packages/editor` via **Style Dictionary** or `@penpot-export/cli`.
- **Installation (choose one):**
  - **Cloud (fastest):** create an account at `https://design.penpot.app`.
  - **Self-host (Docker Compose, Linux with 4+ GiB RAM recommended):**
    ```bash
    wget https://raw.githubusercontent.com/penpot/penpot/main/docker/images/docker-compose.yaml
    docker compose -p penpot -f docker-compose.yaml up -d
    ```
    Accessible by default at `http://localhost:9001`.
- **Official MCP setup (`@penpot/mcp`, Node.js 22+):**
  1. Start the MCP server and plugin server locally:
     ```bash
     npx -y @penpot/mcp@latest
     ```
     This starts the plugin on `http://localhost:4400`, MCP on `http://localhost:4401`, and the WebSocket bridge on port `4402`.
  2. In Penpot (browser), open the file → **Plugins → Load plugin from URL** → `http://localhost:4400/manifest.json` → click **Connect to MCP server** (keep the tab/panel open).
  3. Register in your MCP client:
     - Generic helper: `npx -y add-mcp -g -n penpot http://localhost:4401/mcp`
     - Claude Code: `claude mcp add penpot -t http http://localhost:4401/mcp`
     - VS Code / Cursor (`settings.json`):
       ```json
       {
         "mcp": {
           "servers": {
             "penpot": { "url": "http://localhost:4401/mcp" }
           }
         }
       }
       ```
     - Claude Desktop (`claude_desktop_config.json`, via `mcp-remote`):
       ```json
       {
         "mcpServers": {
           "penpot": {
             "command": "npx",
             "args": ["-y", "mcp-remote", "http://localhost:4401/sse", "--allow-http"]
           }
         }
       }
       ```
- **Token export:** **Tokens** tab → **Tools** menu → export **W3C DTCG JSON** → transform into `tokens.css` (`:root` + `light-dark()`) using Style Dictionary or a simple script.

---

### 2.5 Other Alternatives (with Caveats)
- **Paper (`https://paper.design`):** HTML/CSS canvas with local MCP (Linux desktop), but the free plan is limited to **100 MCP calls/week** — agent design sessions exhaust it quickly.
- **Figma + official MCP (`https://mcp.figma.com/mcp`):** industry standard, but Free/View/Collab plans are limited to **20 MCP read calls/month**. Only worthwhile if you already have a paid Dev/Full seat.
- **Google Stitch (`https://stitch.withgoogle.com`):** free with your own API key (**Stitch Settings → API Keys → Create Key**), good for quick prompt-based drafts and extracting to React.
  ```bash
  claude mcp add --transport http stitch https://stitch.googleapis.com/mcp \
    --header "X-Goog-Api-Key: YOUR_KEY" \
    --scope user
  ```
  Or in JSON (`claude_desktop_config.json` / Cursor) using `npx -y stitch-mcp` with `env.X_GOOG_API_KEY`.
- **Code-first (no external tool):** create a `DESIGN.md` + `tokens.css` (starting from the `light-dark()` palette already validated in `spike/v1-validation:spikes/04-cm6-editor/src/styles.css`) and prototype the Desktop/Android screens directly in HTML/React + Vite (or `packages/ui` from bootstrap). Zero external service dependency, zero MCP quota, and real fidelity to CodeMirror 6 and the Android virtual keyboard/IME.

---

## 3. Notes for Windows + WSL2

On **Windows + WSL2**, the main pitfall is when the **desktop app runs on Windows** and the **coding agent runs inside WSL** (because local Unix sockets / named pipes are not shared across the two environments):

| Option | Friction on Windows + WSL2 | How to configure painlessly |
| :--- | :--- | :--- |
| **Doop** | **Zero** | **Cloud:** browser on Windows + `https://doop.design/mcp` in WSL (HTTPS/OAuth).<br>**Local:** `bun run dev` or `docker compose up` in WSL (`:4300` / `:4400`), opened in the Windows browser via `http://localhost:4300`. |
| **Penpot** | **Low** | Browser on Windows (`design.penpot.app`) + `npx -y @penpot/mcp@latest` in WSL. WSL2 *localhost forwarding* exposes `http://localhost:4400/manifest.json` to the browser plugin and the agent in WSL reaches `http://localhost:4401/mcp`. |
| **Code-first** | **Zero** | Vite/React running in WSL, preview in the Windows browser (`http://localhost:5173`). |
| **Google Stitch** | **Zero** | Browser on Windows + remote HTTPS endpoint `https://stitch.googleapis.com/mcp` in WSL. |
| **OpenPencil** | **Medium** (if app on Windows + agent in WSL) | Install the native app on **Windows** (avoid WSLg + WebKitGTK). Because on Windows it falls back to **localhost TCP (default port `7600`, configurable via `OPENPENCIL_MCP_PORT`)** instead of a Unix socket, enable `networkingMode=mirrored` in `.wslconfig` (or use `openpencil-mcp-http` / run the agent on Windows) so WSL can reach the Windows port. |
| **pen.dev** | **Medium** (if app on Windows + agent in WSL) | Install the native app on **Windows** or the **Remote-WSL** extension in VS Code/Cursor. If the agent runs in WSL talking to the Windows app, enable `networkingMode=mirrored` (and keep Node >= 22.19 in WSL). |

### Quick tip: `networkingMode=mirrored` on Windows 11 (22H2+)
If you choose **OpenPencil** or **pen.dev** on Windows with the agent in WSL2, create/edit `C:\Users\<YourUser>\.wslconfig`:

```ini
[wsl2]
networkingMode=mirrored
```

Then restart WSL in PowerShell:

```powershell
wsl --shutdown
```

---

## 4. Recommendation for `razorbill` v1

Given the project context (solo, Linux, TypeScript/React + CodeMirror 6 + Electron + Capacitor, portfolio value, and expected output for Issue #2 = frames + tokens ready for `packages/ui` and `packages/editor`):

1. **If you want an HTML/CSS canvas with an agent and direct export to React/CSS:** choose **Doop** (cloud beta in 1 command or self-host with Bun/Docker). Pairs directly with the project stack.
2. **If you want a classic design system + W3C DTCG tokens versioned in JSON:** choose **Penpot** (free Cloud + `@penpot/mcp@latest`, or self-host if you prefer offline).
3. **If you want compatibility with local `.pen` files in Git without the 5 agent-days/month limit:** choose **OpenPencil** (`open-pencil/open-pencil` + `@open-pencil/mcp`).
4. **If you want the most pragmatic path with zero extra friction before the vertical code slice:** skip an external canvas and consolidate **Code-first** (`DESIGN.md` + `tokens.css` evolved from `spikes/04-cm6-editor/src/styles.css` + interactive HTML/React prototype for Desktop and mobile viewport).

> **Note:** regardless of the chosen tool, the CSS tokens already started in `spike/v1-validation:spikes/04-cm6-editor/src/styles.css` (`--bg`, `--surface`, `--surface-alt`, `--border`, `--text`, `--muted`, `--accent`, `--tag-bg`, `--danger` with `color-scheme: light dark` and `@supports (color: light-dark(...))`) can serve as the initial baseline so you do not start from scratch.
