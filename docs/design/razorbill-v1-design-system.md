# razorbill v1 — Design System & UI/UX (Issue #2)

> **Canvas Doop:** `https://doop.design/c/Mqsz66ZmmA` (`canvas_id: Mqsz66ZmmA`)
> **Tokens CSS prontos para `packages/ui` e `packages/editor`:** [tokens.css](./tokens.css)
> **Referências:** [Issue #2](https://github.com/DevAntonioJorge/razorbill/issues/2) · [GLOSSARY.md](../../GLOSSARY.md) · [PRD razorbill v1](../prd/razorbill-v1.md) · [Spec Técnica razorbill v1](../spec/razorbill-v1.md)

---

## 1. Direção Estética

- **Conceito (v1.3 — Monocromático Neutro Claro & Escuro):** ambos os temas são **acromáticos** (preto, cinza e branco, sem subtom azulado ou amarelado). Cores semânticas dessaturadas ficam restritas a status de sincronização, Cópia de Conflito e Wikilink inexistente:
  - **Claro neutro:** superfícies `#f5f5f5` → `#ffffff` → `#ebebeb` → `#e2e2e2` (`code-bg: #f2f2f2`), hairlines `#e0e0e0` / `#c4c4c4`, texto `#141414`, acento `#171717` (`on-accent: #fafafa`, `17.4:1`), destaque tonal `#eaeaea` (`accent-ink: #111111`). Semânticos: verde `#287a4f`, âmbar `#8f5b17`, carmesim `#a83b3b`.
  - **Escuro neutro:** superfícies `#0c0c0c` → `#121212` → `#1a1a1a` → `#242424` (`code-bg: #191919`), hairlines `#262626` / `#3a3a3a`, texto e acento em branco `#f5f5f5` (`on-accent: #0c0c0c`, `17.6:1`) e destaque sutil em cinza `#262626`. Semânticos: verde `#7cc99c`, âmbar `#dbb270`, coral `#e08a84`.
  - **Tipografia:** `Plus Jakarta Sans` no corpo da Nota (`--font-note`), harmonizando prosa, código inline e checklists (`Source Serif 4` opcional via `[data-note-font="serif"]`).
- **Contraste (WCAG AA ≥ 4.5:1):**
  - `--color-muted`: `#636363` claro (`5.5:1` sobre `#f5f5f5`, `5.0:1` sobre `#ebebeb`) / `#8f8f8f` escuro (`5.8:1` sobre `#121212`, `5.3:1` sobre `#1a1a1a`).
  - `--color-on-accent`: `#fafafa` claro (`17.4:1`) / `#0c0c0c` escuro (`17.6:1`).
  - Foco visível global em `2px solid var(--color-focus-ring)` com `outline-offset: 2px`.
- **Tipografia em 3 camadas cognitivas (+ preset opcional):**
  - **UI Chrome (`--font-ui`):** `Geist` (`11–13px`, `tabular-nums` em contadores de Backlinks e Revisões).
  - **Corpo da Nota / Live Preview (`--font-note`):** `Plus Jakarta Sans` (`15.5–16px`, `line-height: 1.68`, `max-width: 740px`). Preset editorial opcional: `--font-note-serif: "Source Serif 4"` via `[data-note-font="serif"]`.
  - **Source / Código / Hashes / Tokens (`--font-mono`):** `JetBrains Mono` (`14px` no modo Source, `0.84–0.88em` inline).

---

## 2. Componentes Base (`packages/ui/src/components/`)

Todos os componentes foram criados no Doop com variantes tipadas (`enum`) e tokens CSS puros:

| Componente | ID Doop | Caminho alvo | Variantes / Props |
| :--- | :--- | :--- | :--- |
| `Button` | `c9lf224zi2` | `packages/ui/src/components/Button.tsx` | `tone`: `primary \| secondary \| ghost \| danger`, `size`: `sm \| md \| lg`, `label` |
| `TagChip` | `cc586tduw1` | `packages/ui/src/components/TagChip.tsx` | `active`: `false \| true`, `label`, `count` |
| `SyncBadge` | `cksb7t1mjp` | `packages/ui/src/components/SyncBadge.tsx` | `state`: `online \| syncing \| offline \| error \| conflict`, `label` |
| `ModeToggle` | `cwr90wifqb` | `packages/ui/src/components/ModeToggle.tsx` | `mode`: `live \| source` |
| `VaultTreeItem` | `cvv15clgsl` | `packages/ui/src/components/VaultTreeItem.tsx` | `kind`: `folder \| note \| conflict`, `active`: `false \| true`, `indent`: `0 \| 1 \| 2`, `expanded`: `true \| false` (chevron accordion `▾`/`▸` em pastas), `label` + botão **`⋯` de menu contextual** |
| `BacklinkItem` | `calum44d5w` | `packages/ui/src/components/BacklinkItem.tsx` | `source`, `section`, `snippet` |
| `NoteRow` | `cv4qo86hnn` | `packages/ui/src/components/NoteRow.tsx` | `active`: `false \| true`, `conflict`: `false \| true`, `title`, `updated`, `excerpt`, `path` |
| `InputField` | `c1t7er401q` | `packages/ui/src/components/InputField.tsx` | `mono`: `false \| true`, `label`, `value`, `hint` |
| `MobileIsland` | `ctrjm24yi4` | `packages/ui/src/components/MobileIsland.tsx` | `active`: `vault \| search \| tags \| sync` (ilha flutuante Android com `+` central que abre o **FAB Speed Dial**; oculta quando IME está aberto) |
| `SidebarTabs` | `c035zv0czu` | `packages/ui/src/components/SidebarTabs.tsx` | `active`: `vault \| favorites \| tags` (**somente ícones**, destaque de fundo `--color-accent-subtle` na aba ativa; usado no Desktop e no drawer esquerdo Mobile) |
| `InspectorTabs` | `cr94ye2p31` | `packages/ui/src/components/InspectorTabs.tsx` | `active`: `outline \| backlinks \| links \| info` (**somente ícones**, mesmo destaque de fundo de `SidebarTabs`; usado no inspector direito Desktop e no drawer direito Mobile) |

> **Nota sobre `NoteRow`:** o estado `conflict="true"` usa apenas barra lateral âmbar de 3px + fundo suave, evitando competir com a borda sólida cobalt do item selecionado (`active="true"`) na busca rápida.

---

## 3. Páginas e Frames no Doop

### Página 1 — Design System (`?page=Mqsz66ZmmA:page1`)

| Frame | ID | Tamanho | Preview |
| :--- | :--- | :--- | :--- |
| `01 · Tokens & Tipografia (Light)` | `QBR-9aKo50` | `1280×1017` | `https://doop.design/i/QBR-9aKo50.png?scale=2` |
| `02 · Componentes Base (Dark)` | `URm3MrMlUk` | `1280×860` | `https://doop.design/i/URm3MrMlUk.png?scale=2` |

### Página 2 — Desktop / Electron (`?page=Ss6qC-xsZp`)

| Frame | ID | Escopo coberto | Preview |
| :--- | :--- | :--- | :--- |
| `D1 · Editor Live Preview (Light)` | `j3zQX7v_bZ` | Sidebars colapsáveis, barra superior limpa com popover de Sync, **header da Nota só com caminho + `⋮`**, `SidebarTabs` e `InspectorTabs` somente ícones, pastas em accordion (`referencias` recolhida), Backlinks + Links de saída + código + métricas | `https://doop.design/i/j3zQX7v_bZ.png?scale=2` |
| `D1b · Editor Live Preview (Dark)` | `7xJJWaodEs` | Tema escuro neutro, `SidebarTabs` + `InspectorTabs` somente ícones, header limpo com `⋮`, **menu `⋯` aberto na sidebar com submenu `Mover para… ▸`** (`Renomear`, `Mover`, `Duplicar`, `Copiar Wikilink`, `Revisões`, `Excluir Tombstone`) | `https://doop.design/i/7xJJWaodEs.png?scale=2` |
| `D2 · Editor Source Mode (Dark)` | `yHTFotwL7I` | Modo Source denso (linhas 1–32), `SidebarTabs` em `tags`, `InspectorTabs` em `info`, **menu `⋮` aberto no header da Nota** (contendo `ModeToggle`, Fixar, Revisões `r42`, Copiar Wikilink, Excluir/Tombstone) e **`Enviando r43…` como toast flutuante** | `https://doop.design/i/yHTFotwL7I.png?scale=2` |
| `D3 · Renomear, Mover & Excluir (Light)` | `S2FENUZOiu` | Menu de contexto + rename com preview de atualização de 4 Wikilinks + exclusão gravando **Tombstone** | `https://doop.design/i/S2FENUZOiu.png?scale=2` |
| `D4 · Busca Rápida & Tags (Dark)` | `X1FVV3x-WC` | Command palette (`Ctrl+K`), filtro por Tags, criação rápida de Nota inexistente | `https://doop.design/i/X1FVV3x-WC.png?scale=2` |
| `D5 · Sync & Cópia de Conflito (Light)` | `MYLC2SY4i0` | Status do Dispositivo, diff lado a lado alinhado ao **Base Snapshot** `r41`, resolução segura | `https://doop.design/i/MYLC2SY4i0.png?scale=2` |
| `D6 · Onboarding Desktop (Light)` | `_G4xPMwGCc` | Escolha da pasta local do Vault + URL do servidor + Token de Dispositivo + check `/health` | `https://doop.design/i/_G4xPMwGCc.png?scale=2` |

### Página 3 — Android / Capacitor (`?page=m1v8SG4h2W`)

| Frame | ID | Escopo coberto | Preview |
| :--- | :--- | :--- | :--- |
| `M1 · Vault & Navegação Inferior (Light)` | `BZfIuIUrba` | Pastas, filtro horizontal por Tags, banner de conflito, **ilha flutuante (`MobileIsland`) com `+` central em destaque** | `https://doop.design/i/BZfIuIUrba.png?scale=2` |
| `M2 · Editor Live Preview Mobile (Light)` | `Zfm8UNIBh1` | Barra superior limpa com **mesmos ícones de painel esquerdo/direito do Desktop**, caminho da Nota e menu `⋮`; corpo `Plus Jakarta Sans` + `MobileIsland` | `https://doop.design/i/Zfm8UNIBh1.png?scale=2` |
| `M3 · Editor com Teclado IME (Dark)` | `x9mO-p6eDG` | **Ergonomia Android/IME:** teclado PT-BR aberto + barra de atalhos Markdown (`[[ ]]`, `#`, `**`, `- [ ]`, `</>`, `↩`, `Source`) ancorada acima do teclado + composição ativa sem oclusão do cursor | `https://doop.design/i/x9mO-p6eDG.png?scale=2` |
| `M4 · Busca Rápida & Tags Mobile (Dark)` | `m5NY9BijJx` | Busca local tela cheia, filtro por Tags, criação de Nota faltante, **ilha flutuante (`MobileIsland` dark)** | `https://doop.design/i/m5NY9BijJx.png?scale=2` |
| `M5 · Sync & Conflito Mobile (Light)` | `QwHnzEiIxS` | Card de Dispositivo (sandbox privado), diff empilhado, CTAs full-width (44px), **ilha flutuante (`MobileIsland`)** | `https://doop.design/i/QwHnzEiIxS.png?scale=2` |
| `M6 · Onboarding Android (Light)` | `WtCiZ6Uum7` | Onboarding sem seletor de pasta externa (sandbox privado) + URL do servidor + Token de Dispositivo | `https://doop.design/i/WtCiZ6Uum7.png?scale=2` |
| `M7 · Drawer Esquerdo Vault (Dark)` | `sZ1YTMBTKj` | Drawer lateral esquerdo sobre scrim: mesmo ícone de painel do Desktop, `SidebarTabs` somente ícones, pastas em accordion (`▾`/`▸`), botão `⋯` por item, footer `Pixel-8 · sandbox` + `⚙` | `https://doop.design/i/sZ1YTMBTKj.png?scale=2` |
| `M8 · FAB Speed Dial do + Mobile (Dark)` | `FuuH5FTbKY` | Estado aberto do `+` central (**FAB Speed Dial** animado, estilo Obsidian mobile): `+` vira `×`, scrim escuro e 4 ações do escopo v1 (`Nova Nota`, `Nota do Diário`, `Nova Pasta`, `Busca Rápida`) | `https://doop.design/i/FuuH5FTbKY.png?scale=2` |
| `M9 · Drawer Direito Backlinks (Light)` | `E4AniYpg_7` | Drawer lateral direito sobre scrim: mesmo ícone de painel do Desktop, `InspectorTabs` somente ícones (`backlinks` ativo), 3 `BacklinkItem`s e card de `1 Cópia de Conflito` | `https://doop.design/i/E4AniYpg_7.png?scale=2` |

---

## 4. Checklist de Vocabulário Canônico (`GLOSSARY.md`)

- **Vault**, **Nota**, **Revisão**, **Base Snapshot**, **Cópia de Conflito**, **Tombstone**, **Dispositivo**, **Token de Dispositivo**, **Wikilink**, **Backlink**, **Tag** aplicados consistentemente em todos os frames e guidelines do canvas.

---

## 5. Exportação Direta via API do Doop

- CSS variables: `https://doop.design/api/canvases/Mqsz66ZmmA/tokens?format=css`
- Tailwind v4 `@theme`: `https://doop.design/api/canvases/Mqsz66ZmmA/tokens?format=tailwind`
- Styleguide Markdown: `https://doop.design/api/canvases/Mqsz66ZmmA/styleguide.md`

---

## 6. Notas de Implementação (`packages/ui` e `packages/editor`)

1. Importar [tokens.css](./tokens.css) no ponto de entrada de `packages/ui`; os aliases legados (`--bg`, `--surface`, `--accent`, `--tag-bg`, `--danger`) mantêm compatibilidade imediata com o CSS do spike CodeMirror 6.
2. Em `packages/editor`, mapear:
   - Wikilink existente: `color: var(--color-accent); border-bottom: 1px solid currentColor;`
   - Wikilink inexistente: `color: var(--color-danger); border-bottom: 1px dashed currentColor;`
   - Inline code: `background: var(--color-code-bg); font-family: var(--font-mono);`
   - Corpo Live Preview: `font-family: var(--font-note); font-size: var(--text-note); line-height: var(--leading-note);`
   - Modo Source: `font-family: var(--font-mono); font-size: var(--text-mono);`
3. No Android (Capacitor), usar `visualViewport` / `Keyboard` plugin para ancorar a barra de atalhos Markdown diretamente acima do teclado virtual (IME) e garantir `scrollIntoView` na linha do cursor.
