# Spec Técnica: razorbill v1

> **Status:** Rascunho para revisão (pronto para quebra em GitHub Issues após confirmação)
> **Origens:** [PRD razorbill v1](../prd/razorbill-v1.md) · [GLOSSARY](../../GLOSSARY.md) · ADRs [0001](../adr/0001-markdown-files-as-source-of-truth.md), [0002](../adr/0002-electron-and-capacitor-shells.md), [0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md), [0004](../adr/0004-self-hosted-bun-single-user-sync-server.md)
> **Evidência empírica:** branch `spike/v1-validation` (commit `9e98260`, descartável fora de `main`)

---

## 1. Decisões Fechadas

| Tema | Decisão para o v1 | Base / Validação |
| :--- | :--- | :--- |
| Fonte da verdade | Arquivos `.md` reais em disco (pasta escolhida no desktop; sandbox privado no Android). | [ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md) |
| Cascas de plataforma | **Electron** (desktop) e **Capacitor** (Android) sobre core TypeScript compartilhado e `FileSystemAdapter`. | [ADR-0002](../adr/0002-electron-and-capacitor-shells.md) |
| Stack de UI compartilhada | **React** (TypeScript + Vite) consumindo o core compartilhado. | Decisão pós-spike |
| Editor Markdown padrão | **CodeMirror 6** em modo *Live Preview* inline por padrão, com toggle rápido para *Source*. | Spike 4 (`spikes/04-cm6-editor`, ~181 kB gzip) + validação futura em Android real |
| Índice local | TypeScript puro em memória compartilhado entre desktop e Android (metadados de sync persistidos em disco/IndexedDB). | Spike 3 (`spikes/03-local-index-bench`) |
| Classificação de renomeação externa (desktop) | Heurística `guarded-hash` em janela ~300 ms (`>= 32 B`, hash único em `deleted`/`created` e 0 cópias sobreviventes no **Vault**); ambiguidades caem para exclusão + criação. | Spike 2 (`spikes/02-rename-heuristic`: 8/11 OK, 0 falsos positivos) |
| Sincronização e conflitos | Protocolo próprio por **Revisão**, hash SHA-256 e **Base Snapshot**, concorrência otimista (`baseRev`) no servidor; fase 1 LWW + **Cópia de Conflito** evoluindo para **3-way merge** por linha no cliente. | [ADR-0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md) |
| Envelope de payload | Campo versionado `encoding: "plain" \| "e2e-v1"` desde o v1 nas tabelas `notes`/`revisions` e no wire JSON (sem criptografia no v1). | Spike 1 + preparo de evolução futura |
| Servidor de sincronização | **Bun** compilado em binário único (`linux-x64`), `bun:sqlite` em modo WAL, single-user, sem E2E no v1. | [ADR-0004](../adr/0004-self-hosted-bun-single-user-sync-server.md) + Spike 1 (`231 ms` build, `154 MB`, `~1 ms` startup, `~24.6 MB` RSS) |
| **Tokens de Dispositivo** | Subcomandos CLI no próprio binário (`token:create`, `token:list`, `token:revoke`); apenas `SHA-256(token)` + prefixo exibível + cursor por **Dispositivo** no SQLite. | Spike 1 (`spikes/01-bun-compile-sqlite`) |

> Pesquisa de editores alternativos (**TanStack Markdown**, **Highlights** e editores em bloco como **BlockNote** com round-trip `.md`) está registrada para depois do v1 em [#1](https://github.com/DevAntonioJorge/razorbill/issues/1).

---

## 2. Arquitetura de Módulos e Limites

Monorepo pnpm em TypeScript (sugestão de layout):

```text
packages/
  core/          # Domínio puro, FileSystemAdapter, parser Markdown, índice local,
                 # detector guarded-hash, motor de sync e 3-way merge (sem DOM/Node/Capacitor)
  protocol/      # Tipos e schemas wire compartilhados entre clientes e servidor Bun
  editor/        # Integração CodeMirror 6 (Live Preview + toggle Source + Wikilinks/Tags)
  ui/            # Aplicação React compartilhada (árvore de Vault, busca, Backlinks, Tags, conflitos)
apps/
  desktop/       # Casca fina Electron (IPC, fs + watcher nativo, persistência de metadados)
  mobile/        # Casca fina Capacitor Android (Filesystem no sandbox privado, lifecycle)
  sync-server/   # Servidor HTTP Bun + SQLite WAL + CLI de Tokens de Dispositivo
```

### Invariantes de fronteira
- `packages/core` e `packages/protocol` **não** importam APIs de Electron, Capacitor, `node:fs` ou DOM — permitem testar todo o domínio e o motor de sincronização em memória ou sobre pasta scratch.
- `FileSystemAdapter` expõe operações mínimas e determinísticas (`read`, `write`, `delete`, `move`, `list`, `stat`, `hash`) com caminhos relativos POSIX normalizados (`/`).
- No desktop, apenas a casca Electron observa mutações externas (`watch`) e alimenta o classificador `guarded-hash` de `packages/core`. No Android, todas as mutações passam pelo próprio app ([ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md)).

---

## 3. Modelo de Dados Local e Persistência

### 3.1 Arquivos `.md` (fonte da verdade)
- Caminhos relativos ao root do **Vault**, sempre com separador `/`, sem `..` nem paths absolutos.
- Extensão obrigatória `.md`, codificação UTF-8.
- Escritas do app usam gravação atômica (`.tmp` + rename sobre o destino) quando suportado pela plataforma.

### 3.2 Metadados locais por **Dispositivo** (cache auxiliar, reconstruível exceto estado de sync)
- `deviceState`: `{ serverUrl, deviceId, lastCursor }`.
- `noteMeta[noteId]`:
  - `path`: caminho relativo atual no **Vault**.
  - `lastSyncedRev`: última **Revisão** confirmada no servidor (`0` se nunca sincronizada).
  - `lastSyncedHash`: SHA-256 do conteúdo confirmado nessa **Revisão**.
  - `lastLocalHash`: último SHA-256 observado em disco (para detectar dirty local/edição externa).
  - `deleted`: booleano indicando **Tombstone** pendente/aplicado.
  - `baseSnapshot`: conteúdo exato da **Nota** em `lastSyncedRev` (**Base Snapshot**).
- Armazenamento recomendado:
  - Desktop: arquivo SQLite local (fora do **Vault** sincronizado, ex.: `userData` do Electron) ou diretório de estado do app.
  - Android: pasta de dados privada do app (separada da pasta `.md` do **Vault**), ou IndexedDB/Preferences para cursor + arquivos snapshot por `noteId`.
- **Regras:** nunca gravar metadados internos dentro da árvore `.md` do usuário; o **Base Snapshot** nunca é confundido com uma **Nota** real.

---

## 4. Protocolo de Sincronização (v1)

### 4.1 Envelope de payload
Todo corpo de **Nota** trafegado e persistido carrega o campo explícito `encoding`:

```ts
type PayloadEncoding = "plain" | "e2e-v1";
```

- No v1, o servidor aceita e retorna apenas `"plain"`. Requisições com `"e2e-v1"` são rejeitadas com `400 unsupported_encoding` até que E2E seja implementado.
- **Observação para E2E futuro:** quando `"e2e-v1"` for introduzido, `path` também precisará ser tratado (criptografado dentro do envelope ou substituído por metadado opaco) — no v1 `path` permanece em texto plano para depuração e ordenação simples.

### 4.2 Endpoints HTTP (`/v1`)
Todas as rotas exceto `/health` exigem `Authorization: Bearer <token>`.

| Método e rota | Descrição | Regras e respostas |
| :--- | :--- | :--- |
| `GET /health` | Liveness/readiness | `200 { ok: true, runtime, journalMode }` (sem auth). |
| `PUT /v1/notes/:noteId` | Cria ou atualiza uma **Nota** | Body: `{ path, baseRev, encoding, content, contentHash? }`.<br>Se `baseRev !== currentRev` → `409 { conflict: true, currentRev, deleted, note }`.<br>Se válido → `200 { noteId, rev, contentHash, encoding }`. |
| `DELETE /v1/notes/:noteId?baseRev=N` | Grava **Tombstone** | Se inexistente → `404`.<br>Se `baseRev !== currentRev` → `409 { conflict: true, currentRev, deleted }`.<br>Se válido → `200 { noteId, rev, tombstone: true }`. |
| `GET /v1/changes?since=N&limit=500` | Pull incremental por **Revisão** | Retorna `{ cursor, hasMore, changes }` ordenado por `rev ASC`. Atualiza `devices.last_cursor = MAX(last_cursor, cursor)`. |

### 4.3 Algoritmo de sincronização no cliente (pull-first)
1. **Pull:** busca páginas em `GET /v1/changes?since=lastCursor` até `hasMore === false`.
2. **Para cada mudança remota `(noteId, rev, path, deleted, content, contentHash)`:**
   - **Caso remoto novo e local inexistente:** grava `.md` (se não for **Tombstone**), salva **Base Snapshot** e `lastSyncedRev = rev`.
   - **Caso local limpo (`localHash === lastSyncedHash`):**
     - Se `deleted`: remove `.md` local e marca **Tombstone**.
     - Senão: aplica conteúdo (e rename se `path` mudou), atualiza **Base Snapshot** e `lastSyncedRev = rev`.
   - **Caso concorrente (`localHash !== lastSyncedHash` e `rev > lastSyncedRev`):**
     - Se `localHash === contentHash` (convergente): apenas atualiza **Base Snapshot** e `lastSyncedRev = rev`.
     - **Fase 1 (MVP):** preserva a versão remota no `path` principal e grava a versão local divergente como **Cópia de Conflito** (`<nome> (conflito <YYYY-MM-DD HHmm> <devicePrefix>).md`, novo `noteId`), garantindo zero perda silenciosa.
     - **Fase 2 (mesmo protocolo):** executa **3-way merge** por linha (`baseSnapshot`, `localContent`, `remoteContent`). Merge limpo → atualiza local + agenda push com `baseRev = rev`. Hunks conflitantes → grava **Cópia de Conflito** (ou opt-in de marcadores) sem perder nenhum byte.
3. **Push:** envia mutações locais pendentes (`PUT` / `DELETE`) com `baseRev = lastSyncedRev`.
   - Em `409 Conflict`, reexecuta imediatamente o tratamento concorrente (pull + resolução) com retry limitado (ex.: 3 tentativas).
4. **Avanço de cursor:** `lastCursor` só é persistido localmente após aplicar o lote com sucesso em disco.

---

## 5. Servidor Bun e **Tokens de Dispositivo**

### 5.1 Esquema SQLite (`WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 3000`)
Tabelas mínimas (validadas no Spike 1):
- `meta (key PRIMARY KEY, value)` — `schema_version`.
- `devices (id, label, token_prefix, token_hash UNIQUE, last_cursor, created_at, last_seen_at, revoked_at)`.
- `notes (note_id PRIMARY KEY, path, current_rev, deleted, content_hash, encoding, content, updated_at, updated_by_device)`.
- `revisions (rev INTEGER PRIMARY KEY AUTOINCREMENT, note_id, path, deleted, content_hash, encoding, content, device_id, created_at)` + índice `idx_revisions_note_id`.

### 5.2 CLI embutida no binário único
O mesmo executável serve o servidor HTTP e gerencia **Tokens de Dispositivo**:
- `razorbill-sync serve` — inicia o servidor HTTP (`RAZORBILL_DB`, `RAZORBILL_HOST`, `RAZORBILL_PORT`).
- `razorbill-sync token:create <label>` — gera `rzb_<random24-base64url>`, exibe o valor bruto **uma única vez** e grava apenas `SHA-256(token)` + `token_prefix`.
- `razorbill-sync token:list` — lista `id`, `label`, `token_prefix`, `last_cursor`, `created_at`, `last_seen_at`, `revoked_at`.
- `razorbill-sync token:revoke <deviceId>` — preenche `revoked_at`; a próxima requisição desse **Dispositivo** recebe `401`.

### 5.3 Empacotamento e operação
- Alvo inicial: `bun build --compile --target=bun-linux-x64` (`231 ms`, `154 MB`, `~1 ms` startup, `~24.6 MB` RSS no Spike 1).
- **Atenção de deploy:** o binário padrão é linkado dinamicamente à `glibc` (`/lib64/ld-linux-x86-64.so.2`). Em containers, usar base Debian slim / `distroless/cc` (ou validar build `musl` antes de usar Alpine).
- **Shutdown limpo:** capturar `SIGTERM` e `SIGINT`, encerrar servidor HTTP, executar `PRAGMA wal_checkpoint(TRUNCATE)` e fechar o banco.
- **TLS:** fora do binário no v1; recomendar reverse proxy (Caddy/Nginx/Cloudflare Tunnel) na frente do servidor.
- **Limitação explícita do v1:** não há compactação de `revisions` no MVP; manter histórico completo de texto é barato para uso single-user, mas adicionar nota/comando de manutenção futura caso o banco cresça.

---

## 6. Detecção de Mudanças Externas no Desktop (`guarded-hash`)

Quando o watcher do desktop reporta eventos na pasta do **Vault**, agrupa-os em uma janela de debounce de **300 ms** e compara o snapshot anterior com o estado atual em disco:

- Arquivo permanece no mesmo `path` com hash alterado (incluindo save atômico `.tmp` + rename) → **`update`** preservando `noteId`.
- Arquivo sumiu (`deleted`) e outro surgiu (`created`) na mesma janela:
  - Só classifica como **`rename`** (preservando `noteId`) se **todas** as condições valerem:
    1. `bytes >= 32` (evita fundir arquivos vazios ou stubs curtos como `# Todo\n`).
    2. O hash aparece exatamente **1 vez** em `deleted` e **1 vez** em `created`.
    3. Não existe nenhuma cópia sobrevivente com o mesmo hash fora de `created` (evita falso positivo em `cp + rm`).
  - Caso contrário → **`delete` (**Tombstone**) + `create` (nova **Nota**)**.

**Limitações aceitas e documentadas:**
- `mv` seguido de edição em menos de 300 ms (`S3`) cai para `delete + create`.
- Swap simultâneo `a.md ↔ b.md` na mesma janela (`S11`) aparece como dois `update`.
- Renomeações feitas **dentro do app** sempre preservam `noteId` e atualizam os **Wikilinks** no **Vault**.

---

## 7. Índice Local (**Wikilinks**, **Backlinks**, **Tags** e Busca)

Implementação pura em TypeScript em memória dentro de `packages/core` (baseada no Spike 3):
- Ignora trechos dentro de blocos de código cercados (`` ``` ``) e código inline (`` `...` ``).
- Extrai **Tags** do frontmatter YAML (`tags: [a, b]` ou lista com `-`) e `#tags` inline.
- Extrai **Wikilinks** `[[Destino]]`, `[[Destino|Alias]]` e `[[Pasta/Destino#Seção]]`, normalizando a chave em lowercase sem `.md`.
- Mantém mapas reversos incrementais (`backlinks`, `tagIndex`, `titleInverted`, `bodyInverted`).
- Atualizações são sempre por **Nota** (`upsert`/`remove`), com custo `< 0.15 ms` p95 medido em 5.000 **Notas**.
- **Nota de escala / memória:** no Spike 3, 5.000 **Notas** (7,67 MB) consumiram `~61 MB` de heap. Para o uso pessoal (~500–2.000 **Notas**, `< 20 MB`), o índice em memória puro é suficiente. Se o uso no Android crescer acima de 5k **Notas**, otimizar trocando `Set<string>` por IDs inteiros (`number`) ou persistir índice compacto em SQLite/IndexedDB.

---

## 8. UI React e Editor CodeMirror 6

- **Editor (`packages/editor`):** CodeMirror 6 com extensão Markdown e plugin próprio de *Live Preview*:
  - Modo padrão: **Live Preview** (headings escalados, `**negrito**`, `*itálico*`, `~~riscado~~`, código inline, blockquotes com marcadores ocultos fora da linha/cursor; checkboxes clicáveis; `[[Wikilinks]]` clicáveis com estilo diferenciado para destino inexistente; `#tags` em chip).
  - Toggle rápido (atalho + botão na topbar): alterna instantaneamente entre **Live Preview** e **Source** preservando estado, histórico de undo/redo e posição do cursor.
  - Garantir regex de **Wikilink** restrita a uma única linha (`[^\]\n|#]+`) para evitar `Decoration.replace` multilinha em `ViewPlugin`.
  - Testar composição IME (acentuação, backspace, seleção por toque) em aparelho Android real assim que o shell Capacitor estiver de pé.
- **UI React (`packages/ui`):**
  - Navegação de pastas e **Notas** (criar, renomear dentro do app atualizando **Wikilinks**, mover, excluir).
  - Painel de **Backlinks** da **Nota** ativa, filtro por **Tags** e busca rápida por título/conteúdo (command palette / modal).
  - Indicador discreto de estado de sincronização (online/syncing/offline/erro/conflitos) e visualização de **Cópias de Conflito**.
  - Suporte a tema claro/escuro respeitando `color-scheme: light dark` do sistema.

---

## 9. Estratégia de Testes e Critérios de Aceite do v1

- **Testes unitários/integração do `core` (em memória, sem Electron/Android):**
  - Classificador `guarded-hash` cobrindo os cenários `S1`–`S11` do Spike 2.
  - Parser e índice local (frontmatter, **Wikilinks** com alias/seção, **Backlinks**, **Tags**, guarda de blocos de código, reindexação incremental e atualização de **Wikilinks** em rename interno).
  - Motor de sync sobre `FileSystemAdapter` em memória simulando 2 **Dispositivos** offline/online: criação, edição, rename, exclusão (**Tombstone** sem ressurreição), convergência, conflito (`409` → **Cópia de Conflito** → fase 2 **3-way merge**).
- **Testes de contrato do servidor Bun:**
  - Auth/revogação de **Token de Dispositivo**, concorrência otimista `baseRev`, **Tombstone**, cursor incremental paginado, rejeição de `encoding: "e2e-v1"`, persistência após `SIGTERM` + restart.
- **Smoke test manual em plataforma real:**
  - Desktop Electron: abrir pasta existente, editar externamente no editor/terminal, mover arquivo (`mv`) e sincronizar.
  - Android Capacitor: instalar APK, parear com servidor via **Token de Dispositivo**, digitar com IME PT-BR em *Live Preview* e *Source*, alternar offline/online e confirmar convergência.

---

## 10. Ordem Recomendada de Implementação (Fatias Verticais)

1. **Bootstrap do monorepo + `packages/protocol` + `packages/core` (adapter em memória + índice local)**
2. **Servidor Bun (`apps/sync-server`) + CLI de **Tokens de Dispositivo** + build binário `linux-x64`**
3. **Motor de sincronização (fase 1: pull-first, cursor, **Tombstones**, LWW + **Cópia de Conflito**) + testes multi-dispositivo em memória**
4. **Editor CodeMirror 6 (`packages/editor`: *Live Preview* + toggle *Source*) + UI React (`packages/ui`)**
5. **Casca Desktop Electron (`apps/desktop`) com `FileSystemAdapter` real e watcher `guarded-hash`**
6. **Casca Android Capacitor (`apps/mobile`) + validação real de WebView/IME e sync offline/online**
7. **Evolução do motor de sync (fase 2): **3-way merge** por linha no cliente sobre o mesmo protocolo**

---

## 11. Fora de Escopo no v1 / Evoluções Futuras

- Anexos e arquivos binários.
- E2E real (`encoding: "e2e-v1"` + decisão sobre criptografia de `path`).
- Graph view, canvas, plugins/temas customizados, multi-user e cliente web standalone.
- Pesquisa/spike de editores alternativos (**TanStack Markdown**, **Highlights**, **BlockNote** + round-trip `.md`): [#1](https://github.com/DevAntonioJorge/razorbill/issues/1).
- Compactação/limpeza de histórico antigo em `revisions` no servidor.
