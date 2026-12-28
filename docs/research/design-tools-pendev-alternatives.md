# Pesquisa: Alternativas ao pen.dev e Configuração (Issue #2)

> **Contexto:** [Issue #2 — Design UI/UX e design system](https://github.com/DevAntonioJorge/razorbill/issues/2) · [PRD razorbill v1](../prd/razorbill-v1.md) · [Spec Técnica razorbill v1](../spec/razorbill-v1.md)
> **Objetivo:** Comparar o **pen.dev** (antigo Pencil) com alternativas para projetar o design system, fluxos desktop (Electron) e Android (Capacitor) e tokens CSS/React/CodeMirror 6 do `razorbill` v1, priorizando custo zero, suporte a Linux, integração MCP com agentes de código e exportação limpa de tokens.
> **Nota:** Os preços, limites de tier e comandos refletem documentação pública consultada em dezembro de 2026; confirme sempre na página oficial antes de adotar.

---

## 1. Resumo Comparativo

| Ferramenta | Licença / Custo | Linux | MCP para agentes | Formato / Exportação | Melhor para |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **pen.dev** *(referência)* | Freemium: Free ($0, **5 agent-days/mês**; MCP ilimitado nos dias ativos); Pro $16/mês anual ($20 mensal) | AppImage, `tar.gz`, AUR (`pen-dev-bin`), extensão VS Code/Cursor | Nativo (`Settings → MCP` / `@pen.dev/mcp-server`) | `.pen` (JSON versionável em Git) | Quem quer manter o formato `.pen` e só precisa de poucos dias/mês de agente |
| **OpenPencil** (`open-pencil/open-pencil`) | **Open source (MIT)** (cloud server Apache 2.0) | Desktop Tauri v2 (requer WebKitGTK 2.40+); build via Bun | Nativo (`@open-pencil/mcp`, stdio, 100+ tools) | Lê/escreve **`.pen`**, `.fig`, `.sketch`; extração de tokens | Melhor substituto local e **100% open source** compatível com `.pen` |
| **Doop** (`doop-design/doop`) | **Open source (AGPL-3.0)**; free em self-host (Docker/Bun) e beta em nuvem | Web + desktop Linux + extensão VS Code/Cursor | Nativo (`https://doop.design/mcp` ou `/mcp` local, Streamable HTTP + OAuth) | Frames em **HTML/CSS real** + tokens em CSS vars, Tailwind e Markdown | Melhor fluxo **web/HTML-first** com tokens prontos para `packages/ui` (React) |
| **Penpot** (`penpot/penpot`) | **Open source (MPL-2.0)**; 100% free self-hosted ou Free no Cloud (`design.penpot.app`) | Web (Cloud ou Docker Compose) | Oficial (`@penpot/mcp`, HTTP/SSE + plugin WebSocket) | **W3C DTCG JSON nativo** (conversão para CSS vars via Style Dictionary / CLI) | Melhor para design system **clássico/vetorial** e tokens padronizados W3C sem limite |
| **Paper** (`paper.design`) | Freemium: Free ($0, **100 chamadas MCP/semana**); Pro $16/mês anual ($20 mensal) | Desktop app Linux | Local (requer Paper Desktop aberto) | Canvas HTML/CSS | Alternativa proprietária parecida com Doop, mas com cota semanal baixa no Free |
| **Figma + Figma MCP** | Freemium: Free/View (**20 leituras MCP/mês**); Dev seat pago (200/dia Pro/Org) | Web / comunitário | Oficial (`https://mcp.figma.com/mcp`) | Variáveis, Dev Mode, Code Connect | Colaboração com designers que já usam Figma; pouco atraente solo no plano Free |
| **Google Stitch** (`stitch.withgoogle.com`) | Gratuito (API key própria no Stitch Settings) | Web | Remoto (`https://stitch.googleapis.com/mcp` ou `npx stitch-mcp`) | HTML/UI gerada por IA ("Design DNA") | Geração rápida de rascunhos/telas iniciais por prompt direto para React |
| **Code-first (sem canvas externo)** | Gratuito (no próprio repo) | Nativo (Vite/React) | N/A (agente edita direto código + `DESIGN.md`) | `tokens.css` (`light-dark()`) + componentes React + CM6 real | Menor atrito e **zero divergência** com CodeMirror 6 e IME Android |

---

## 2. Detalhe e Configuração de Cada Opção

### 2.1 pen.dev (referência)
- **Fontes:** `https://pen.dev` · documentação em `docs.pencil.dev` / `docs.pen.dev` · pacote `@pen.dev/cli` e `@pen.dev/mcp-server`.
- **Limitações do Free:** 5 *agent-days*/mês e 25 gerações de imagem/SVG por mês; uso local de arquivos `.pen` e chamadas MCP nos dias ativos são livres.
- **Instalação no Linux:**
  - AppImage (`chmod +x Pen-linux-x86_64.AppImage && ./Pen-linux-x86_64.AppImage`) ou `tar.gz` oficial;
  - No Arch Linux (AUR): `yay -S pen-dev-bin`;
  - Extensão `pen.dev` no VS Code / Cursor / Open VSX;
  - CLI opcional (Node.js >= 22.19):
    ```bash
    npm install -g @pen.dev/cli
    pen login
    ```
- **Configuração MCP:**
  - Automática: abrir o app desktop ou extensão com um `.pen` aberto → **Settings → MCP** e ativar seu agente (Claude Code, Codex, Gemini CLI, etc.).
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
  - *Atenção:* o app desktop ou extensão precisa permanecer aberto com o arquivo `.pen` ativo.

---

### 2.2 OpenPencil (`open-pencil/open-pencil`) — substituto local open source
- **Fontes:** `https://github.com/open-pencil/open-pencil` · pacote `@open-pencil/mcp` · `@open-pencil/cli`.
- **Por que se destaca:** MIT, local-first, construído em **Tauri v2 + Bun** (sem Electron), lê/escreve **`.pen`**, `.fig` e `.sketch`, e oferece servidor MCP com 100+ ferramentas (criação de layers, auto-layout, tokens, consulta XPath e lint) **sem cota de agent-days**.
- **Instalação:**
  - Releases no GitHub: `https://github.com/open-pencil/open-pencil/releases` (no Linux, requer **WebKitGTK 2.40+**; alternativamente via Homebrew cask `brew install --cask openpencil` ou rodando do fonte com Bun: `bun install && bun run tauri dev`).
  - MCP (via `npx` ou global):
    ```bash
    npm install -g @open-pencil/mcp
    # ou sob demanda via npx / bun x
    ```
- **Configuração MCP (`stdio`):**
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
  *(Com Bun: `"command": "bun", "args": ["x", "@open-pencil/mcp", "stdio"]`.)*
- **Requisito:** o app desktop do OpenPencil precisa estar rodando localmente com o documento aberto.

---

### 2.3 Doop (`doop-design/doop`) — melhor fluxo HTML/CSS + React
- **Fontes:** `https://github.com/doop-design/doop` · `https://doop.design` · endpoint MCP `https://doop.design/mcp`.
- **Por que se destaca:** open source (**AGPL-3.0**), gratuito em self-host e durante o beta em nuvem. Cada frame do canvas é **HTML/CSS real** em iframe sandboxed, e o painel de design tokens exporta direto para **CSS variables, Tailwind e Markdown** — encaixe natural para `packages/ui` (React) e já usa **Bun** como stack (mesmo runtime do `apps/sync-server` do `razorbill`).
- **Opção A — Cloud (sem subir infraestrutura):**
  - Claude Code:
    ```bash
    claude mcp add --transport http doop https://doop.design/mcp
    ```
    Depois execute `/mcp` no cliente para concluir a autenticação OAuth.
  - Outros clientes MCP com suporte a Streamable HTTP: apontar para `https://doop.design/mcp`.
- **Opção B — Self-host local (Docker Compose):**
  ```bash
  git clone https://github.com/doop-design/doop.git
  cd doop
  docker compose up
  ```
  Sobe app + Postgres (porta `4400`); aponte o MCP para o endpoint `/mcp` local.
- **Opção C — Desenvolvimento local (Bun, pglite embutido sem Docker):**
  ```bash
  bun install
  bun run dev
  ```
  Web em `http://localhost:4300` e API/MCP em `http://localhost:4400`.

---

### 2.4 Penpot (`penpot/penpot`) — melhor para design system clássico e tokens W3C
- **Fontes:** `https://penpot.app` · `https://design.penpot.app` · `https://github.com/penpot/penpot` · `@penpot/mcp`.
- **Por que se destaca:** open source (**MPL-2.0**), gratuito no Cloud (plano Free com recursos completos para times pequenos) e 100% livre em self-host. Possui suporte **nativo** a **Design Tokens no padrão W3C DTCG JSON** (incluindo temas claro/escuro), que podem ser convertidos em CSS variables para `packages/ui` e `packages/editor` via **Style Dictionary** ou `@penpot-export/cli`.
- **Instalação (escolher uma):**
  - **Cloud (mais rápido):** criar conta em `https://design.penpot.app`.
  - **Self-host (Docker Compose, recomendado Linux com 4+ GiB RAM):**
    ```bash
    wget https://raw.githubusercontent.com/penpot/penpot/main/docker/images/docker-compose.yaml
    docker compose -p penpot -f docker-compose.yaml up -d
    ```
    Acessível por padrão em `http://localhost:9001`.
- **Configuração do MCP oficial (`@penpot/mcp`, Node.js 22+):**
  1. Inicie o servidor MCP e o servidor do plugin localmente:
     ```bash
     npx -y @penpot/mcp@latest
     ```
     Isso sobe o plugin em `http://localhost:4400`, o MCP em `http://localhost:4401` e o bridge WebSocket na porta `4402`.
  2. No Penpot (browser), abra o arquivo → menu **Plugins → Load plugin from URL** → `http://localhost:4400/manifest.json` → clique em **Connect to MCP server** (mantenha a aba/painel aberto).
  3. Registre no cliente MCP:
     - Helper genérico: `npx -y add-mcp -g -n penpot http://localhost:4401/mcp`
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
- **Exportação de tokens:** aba **Tokens** → menu **Tools** → exportar **W3C DTCG JSON** → transformar em `tokens.css` (`:root` + `light-dark()`) com Style Dictionary ou script simples.

---

### 2.5 Outras alternativas (com ressalvas)
- **Paper (`https://paper.design`):** canvas HTML/CSS com MCP local (desktop Linux), mas o plano gratuito limita a **100 chamadas MCP/semana** — sessões de design com agente esgotam rapidamente.
- **Figma + MCP oficial (`https://mcp.figma.com/mcp`):** padrão de mercado, porém planos Free/View/Collab limitam a **20 chamadas de leitura MCP/mês**. Só compensa se já houver assinatura Dev/Full paga.
- **Google Stitch (`https://stitch.withgoogle.com`):** gratuito com API key própria (**Stitch Settings → API Keys → Create Key**), bom para rascunhos rápidos via prompt e extração para React.
  ```bash
  claude mcp add --transport http stitch https://stitch.googleapis.com/mcp \
    --header "X-Goog-Api-Key: SUA_CHAVE" \
    --scope user
  ```
  Ou em JSON (`claude_desktop_config.json` / Cursor) usando `npx -y stitch-mcp` com `env.X_GOOG_API_KEY`.
- **Code-first (sem ferramenta externa):** criar um `DESIGN.md` + `tokens.css` (partindo da paleta `light-dark()` já validada em `spike/v1-validation:spikes/04-cm6-editor/src/styles.css`) e prototipar as telas Desktop/Android diretamente em HTML/React + Vite (ou `packages/ui` desde o bootstrap). Zero dependência de serviço externo, zero cota de MCP, e fidelidade real ao CodeMirror 6 e ao teclado virtual/IME do Android.

---

## 3. Notas para Windows + WSL2

Em **Windows + WSL2**, a principal pegadinha é quando o **app desktop roda no Windows** e o **agente de código roda dentro do WSL** (porque Unix sockets / named pipes locais não são compartilhados entre os dois ambientes):

| Opção | Atrito no Windows + WSL2 | Como configurar sem dor de cabeça |
| :--- | :--- | :--- |
| **Doop** | **Zero** | **Cloud:** browser no Windows + `https://doop.design/mcp` no WSL (HTTPS/OAuth).<br>**Local:** `bun run dev` ou `docker compose up` no WSL (`:4300` / `:4400`), aberto no browser do Windows via `http://localhost:4300`. |
| **Penpot** | **Baixo** | Browser no Windows (`design.penpot.app`) + `npx -y @penpot/mcp@latest` no WSL. O *localhost forwarding* do WSL2 expõe `http://localhost:4400/manifest.json` para o plugin no browser e o agente no WSL acessa `http://localhost:4401/mcp`. |
| **Code-first** | **Zero** | Vite/React rodando no WSL, preview no browser do Windows (`http://localhost:5173`). |
| **Google Stitch** | **Zero** | Browser no Windows + endpoint HTTPS remoto `https://stitch.googleapis.com/mcp` no WSL. |
| **OpenPencil** | **Médio** (se app no Windows + agente no WSL) | Instale o app nativo no **Windows** (evite WSLg + WebKitGTK). Como no Windows ele cai para **TCP localhost (porta padrão `7600`, ajustável via `OPENPENCIL_MCP_PORT`)** em vez de Unix socket, ative `networkingMode=mirrored` no `.wslconfig` (ou use `openpencil-mcp-http` / rode o agente no Windows) para que o WSL alcance a porta do Windows. |
| **pen.dev** | **Médio** (se app no Windows + agente no WSL) | Instale o app nativo no **Windows** ou a extensão **Remote-WSL** no VS Code/Cursor. Se o agente rodar no WSL falando com o app do Windows, ative `networkingMode=mirrored` (e mantenha Node >= 22.19 no WSL). |

### Dica rápida: `networkingMode=mirrored` no Windows 11 (22H2+)
Se escolher **OpenPencil** ou **pen.dev** no Windows com o agente no WSL2, crie/edite `C:\Users\<SeuUsuario>\.wslconfig`:

```ini
[wsl2]
networkingMode=mirrored
```

Depois reinicie o WSL no PowerShell:

```powershell
wsl --shutdown
```

---

## 4. Recomendação para o `razorbill` v1

Considerando o contexto do projeto (solo, Linux, TypeScript/React + CodeMirror 6 + Electron + Capacitor, valor de portfólio e saída esperada da Issue #2 = frames + tokens prontos para `packages/ui` e `packages/editor`):

1. **Se quiser canvas HTML/CSS com agente e exportação direta para React/CSS:** escolha **Doop** (beta cloud em 1 comando ou self-host com Bun/Docker). Combina diretamente com o stack do projeto.
2. **Se quiser design system clássico + tokens W3C DTCG versionados em JSON:** escolha **Penpot** (Cloud gratuito + `@penpot/mcp@latest`, ou self-host se preferir offline).
3. **Se quiser compatibilidade com arquivos `.pen` locais no Git sem limite de 5 agent-days/mês:** escolha **OpenPencil** (`open-pencil/open-pencil` + `@open-pencil/mcp`).
4. **Se quiser o caminho mais pragmático e sem fricção extra antes da fatia vertical de código:** pular canvas externo e consolidar **Code-first** (`DESIGN.md` + `tokens.css` evoluído do `spikes/04-cm6-editor/src/styles.css` + protótipo interativo em HTML/React para Desktop e viewport mobile).

> **Observação:** independente da ferramenta escolhida, os tokens CSS já iniciados em `spike/v1-validation:spikes/04-cm6-editor/src/styles.css` (`--bg`, `--surface`, `--surface-alt`, `--border`, `--text`, `--muted`, `--accent`, `--tag-bg`, `--danger` com `color-scheme: light dark` e `@supports (color: light-dark(...))`) podem servir de base inicial para não começar do zero.
