# razorbill v1 — Design System & UI/UX (Issue #2)

> **Doop Canvas:** `https://doop.design/c/Mqsz66ZmmA` (`canvas_id: Mqsz66ZmmA`)
> **CSS tokens ready for `packages/ui` and `packages/editor`:** [tokens.css](./tokens.css)
> **References:** [Issue #2](https://github.com/DevAntonioJorge/razorbill/issues/2) · [GLOSSARY.md](../../GLOSSARY.md) · [PRD razorbill v1](../prd/razorbill-v1.md) · [Technical Spec razorbill v1](../spec/razorbill-v1.md)

---

## 1. Aesthetic Direction

- **Concept (v1.3 — Neutral Monochrome Light & Dark):** both themes are **achromatic** (black, gray, and white, with zero blue or yellow cast). Desaturated semantic colors are restricted to sync status, Conflict Copies, and missing Wikilinks:
  - **Neutral light:** surfaces `#f5f5f5` → `#ffffff` → `#ebebeb` → `#e2e2e2` (`code-bg: #f2f2f2`), hairlines `#e0e0e0` / `#c4c4c4`, text `#141414`, accent `#171717` (`on-accent: #fafafa`, `17.4:1`), tonal highlight `#eaeaea` (`accent-ink: #111111`). Semantics: green `#287a4f`, amber `#8f5b17`, crimson `#a83b3b`.
  - **Neutral dark:** surfaces `#0c0c0c` → `#121212` → `#1a1a1a` → `#242424` (`code-bg: #191919`), hairlines `#262626` / `#3a3a3a`, text and accent in white `#f5f5f5` (`on-accent: #0c0c0c`, `17.6:1`), and subtle highlight in gray `#262626`. Semantics: green `#7cc99c`, amber `#dbb270`, coral `#e08a84`.
  - **Typography:** `Plus Jakarta Sans` for the Note body (`--font-note`), harmonizing prose, inline code, and checklists (`Source Serif 4` optional via `[data-note-font="serif"]`).
- **Contrast (WCAG AA ≥ 4.5:1):**
  - `--color-muted`: `#636363` light (`5.5:1` on `#f5f5f5`, `5.0:1` on `#ebebeb`) / `#8f8f8f` dark (`5.8:1` on `#121212`, `5.3:1` on `#1a1a1a`).
  - `--color-on-accent`: `#fafafa` light (`17.4:1`) / `#0c0c0c` dark (`17.6:1`).
  - Global visible focus at `2px solid var(--color-focus-ring)` with `outline-offset: 2px`.
- **3-layer cognitive typography (+ optional preset):**
  - **UI Chrome (`--font-ui`):** `Geist` (`11–13px`, `tabular-nums` on Backlink and Revision counters).
  - **Note Body / Live Preview (`--font-note`):** `Plus Jakarta Sans` (`15.5–16px`, `line-height: 1.68`, `max-width: 740px`). Optional editorial preset: `--font-note-serif: "Source Serif 4"` via `[data-note-font="serif"]`.
  - **Source / Code / Hashes / Tokens (`--font-mono`):** `JetBrains Mono` (`14px` in Source mode, `0.84–0.88em` inline).

---

## 2. Base Components (`packages/ui/src/components/`)

All components were created in Doop with typed variants (`enum`) and pure CSS tokens:

| Component | Doop ID | Target path | Variants / Props |
| :--- | :--- | :--- | :--- |
| `Button` | `c9lf224zi2` | `packages/ui/src/components/Button.tsx` | `tone`: `primary \| secondary \| ghost \| danger`, `size`: `sm \| md \| lg`, `label` |
| `TagChip` | `cc586tduw1` | `packages/ui/src/components/TagChip.tsx` | `active`: `false \| true`, `label`, `count` |
| `SyncBadge` | `cksb7t1mjp` | `packages/ui/src/components/SyncBadge.tsx` | `state`: `online \| syncing \| offline \| error \| conflict`, `label` |
| `ModeToggle` | `cwr90wifqb` | `packages/ui/src/components/ModeToggle.tsx` | `mode`: `live \| source` |
| `VaultTreeItem` | `cvv15clgsl` | `packages/ui/src/components/VaultTreeItem.tsx` | `kind`: `folder \| note \| conflict`, `active`: `false \| true`, `indent`: `0 \| 1 \| 2`, `expanded`: `true \| false` (accordion chevron `▾`/`▸` on folders), `label` + **`⋯` context menu button** |
| `BacklinkItem` | `calum44d5w` | `packages/ui/src/components/BacklinkItem.tsx` | `source`, `section`, `snippet` |
| `NoteRow` | `cv4qo86hnn` | `packages/ui/src/components/NoteRow.tsx` | `active`: `false \| true`, `conflict`: `false \| true`, `title`, `updated`, `excerpt`, `path` |
| `InputField` | `c1t7er401q` | `packages/ui/src/components/InputField.tsx` | `mono`: `false \| true`, `label`, `value`, `hint` |
| `MobileIsland` | `ctrjm24yi4` | `packages/ui/src/components/MobileIsland.tsx` | `active`: `vault \| search \| tags \| sync` (Android floating island with central `+` opening the **FAB Speed Dial**; hidden when IME is open) |
| `SidebarTabs` | `c035zv0czu` | `packages/ui/src/components/SidebarTabs.tsx` | `active`: `vault \| favorites \| tags` (**icons only**, `--color-accent-subtle` background highlight on the active tab; used on Desktop and Mobile left drawer) |
| `InspectorTabs` | `cr94ye2p31` | `packages/ui/src/components/InspectorTabs.tsx` | `active`: `outline \| backlinks \| links \| info` (**icons only**, same background highlight as `SidebarTabs`; used in Desktop right inspector and Mobile right drawer) |

> **Note on `NoteRow`:** the `conflict="true"` state uses only a 3px amber side bar + soft background, avoiding competition with the solid cobalt border of the selected item (`active="true"`) in quick search.

---

## 3. Doop Pages and Frames

### Page 1 — Design System (`?page=Mqsz66ZmmA:page1`)

| Frame | ID | Size | Preview |
| :--- | :--- | :--- | :--- |
| `01 · Tokens & Typography (Light)` | `QBR-9aKo50` | `1280×1017` | `https://doop.design/i/QBR-9aKo50.png?scale=2` |
| `02 · Base Components (Dark)` | `URm3MrMlUk` | `1280×860` | `https://doop.design/i/URm3MrMlUk.png?scale=2` |

### Page 2 — Desktop / Electron (`?page=Ss6qC-xsZp`)

| Frame | ID | Scope covered | Preview |
| :--- | :--- | :--- | :--- |
| `D1 · Editor Live Preview (Light)` | `j3zQX7v_bZ` | Collapsible sidebars, clean top bar with Sync popover, **Note header with only path + `⋮`**, icon-only `SidebarTabs` and `InspectorTabs`, accordion folders (`referencias` collapsed), Backlinks + outgoing links + code + metrics | `https://doop.design/i/j3zQX7v_bZ.png?scale=2` |
| `D1b · Editor Live Preview (Dark)` | `7xJJWaodEs` | Neutral dark theme, icon-only `SidebarTabs` + `InspectorTabs`, clean header with `⋮`, **open `⋯` menu in sidebar with `Move to… ▸` submenu** (`Rename`, `Move`, `Duplicate`, `Copy Wikilink`, `Revisions`, `Delete (Tombstone)`) | `https://doop.design/i/7xJJWaodEs.png?scale=2` |
| `D2 · Editor Source Mode (Dark)` | `yHTFotwL7I` | Dense Source mode (lines 1–32), `SidebarTabs` on `tags`, `InspectorTabs` on `info`, **open `⋮` menu in Note header** (containing `ModeToggle`, Pin, Revisions `r42`, Copy Wikilink, Delete/Tombstone), and **`Uploading r43…` as a floating toast** | `https://doop.design/i/yHTFotwL7I.png?scale=2` |
| `D3 · Rename, Move & Delete (Light)` | `S2FENUZOiu` | Context menu + rename with preview of updating 4 Wikilinks + deletion recording a **Tombstone** | `https://doop.design/i/S2FENUZOiu.png?scale=2` |
| `D4 · Quick Search & Tags (Dark)` | `X1FVV3x-WC` | Command palette (`Ctrl+K`), Tag filter, quick creation of missing Note | `https://doop.design/i/X1FVV3x-WC.png?scale=2` |
| `D5 · Sync & Conflict Copy (Light)` | `MYLC2SY4i0` | Device status, side-by-side diff aligned to **Base Snapshot** `r41`, safe resolution | `https://doop.design/i/MYLC2SY4i0.png?scale=2` |
| `D6 · Onboarding Desktop (Light)` | `_G4xPMwGCc` | Local Vault folder picker + server URL + Device Token + `/health` check | `https://doop.design/i/_G4xPMwGCc.png?scale=2` |

### Page 3 — Android / Capacitor (`?page=m1v8SG4h2W`)

| Frame | ID | Scope covered | Preview |
| :--- | :--- | :--- | :--- |
| `M1 · Vault & Bottom Navigation (Light)` | `BZfIuIUrba` | Folders, horizontal Tag filter, conflict banner, **floating island (`MobileIsland`) with highlighted central `+`** | `https://doop.design/i/BZfIuIUrba.png?scale=2` |
| `M2 · Editor Live Preview Mobile (Light)` | `Zfm8UNIBh1` | Clean top bar with the **same left/right panel icons as Desktop**, Note path and `⋮` menu; `Plus Jakarta Sans` body + `MobileIsland` | `https://doop.design/i/Zfm8UNIBh1.png?scale=2` |
| `M3 · Editor with IME Keyboard (Dark)` | `x9mO-p6eDG` | **Android/IME ergonomics:** open PT-BR keyboard + Markdown shortcut bar (`[[ ]]`, `#`, `**`, `- [ ]`, `</>`, `↩`, `Source`) anchored above the keyboard + active composition without cursor occlusion | `https://doop.design/i/x9mO-p6eDG.png?scale=2` |
| `M4 · Quick Search & Tags Mobile (Dark)` | `m5NY9BijJx` | Full-screen local search, Tag filter, creation of missing Note, **floating island (dark `MobileIsland`)** | `https://doop.design/i/m5NY9BijJx.png?scale=2` |
| `M5 · Sync & Conflict Mobile (Light)` | `QwHnzEiIxS` | Device card (private sandbox), stacked diff, full-width CTAs (44px), **floating island (`MobileIsland`)** | `https://doop.design/i/QwHnzEiIxS.png?scale=2` |
| `M6 · Onboarding Android (Light)` | `WtCiZ6Uum7` | Onboarding without external folder picker (private sandbox) + server URL + Device Token | `https://doop.design/i/WtCiZ6Uum7.png?scale=2` |
| `M7 · Left Drawer Vault (Dark)` | `sZ1YTMBTKj` | Left side drawer over scrim: same panel icon as Desktop, icon-only `SidebarTabs`, accordion folders (`▾`/`▸`), `⋯` button per item, footer `Pixel-8 · sandbox` + `⚙` | `https://doop.design/i/sZ1YTMBTKj.png?scale=2` |
| `M8 · Mobile + FAB Speed Dial (Dark)` | `FuuH5FTbKY` | Open state of the central `+` (animated **FAB Speed Dial**, Obsidian mobile style): `+` becomes `×`, dark scrim, and 4 v1-scope actions (`New Note`, `Daily Note`, `New Folder`, `Quick Search`) | `https://doop.design/i/FuuH5FTbKY.png?scale=2` |
| `M9 · Right Drawer Backlinks (Light)` | `E4AniYpg_7` | Right side drawer over scrim: same panel icon as Desktop, icon-only `InspectorTabs` (`backlinks` active), 3 `BacklinkItem`s, and `1 Conflict Copy` card | `https://doop.design/i/E4AniYpg_7.png?scale=2` |

---

## 4. Canonical Vocabulary Checklist (`GLOSSARY.md`)

- **Vault**, **Note**, **Revision**, **Base Snapshot**, **Conflict Copy**, **Tombstone**, **Device**, **Device Token**, **Wikilink**, **Backlink**, **Tag** applied consistently across all frames and canvas guidelines.

---

## 5. Direct Export via Doop API

- CSS variables: `https://doop.design/api/canvases/Mqsz66ZmmA/tokens?format=css`
- Tailwind v4 `@theme`: `https://doop.design/api/canvases/Mqsz66ZmmA/tokens?format=tailwind`
- Markdown styleguide: `https://doop.design/api/canvases/Mqsz66ZmmA/styleguide.md`

---

## 6. Implementation Notes (`packages/ui` and `packages/editor`)

1. Import [tokens.css](./tokens.css) at the `packages/ui` entry point; legacy aliases (`--bg`, `--surface`, `--accent`, `--tag-bg`, `--danger`) preserve immediate compatibility with the CodeMirror 6 spike CSS.
2. In `packages/editor`, map:
   - Existing Wikilink: `color: var(--color-accent); border-bottom: 1px solid currentColor;`
   - Missing Wikilink: `color: var(--color-danger); border-bottom: 1px dashed currentColor;`
   - Inline code: `background: var(--color-code-bg); font-family: var(--font-mono);`
   - Live Preview body: `font-family: var(--font-note); font-size: var(--text-note); line-height: var(--leading-note);`
   - Source mode: `font-family: var(--font-mono); font-size: var(--text-mono);`
3. On Android (Capacitor), use `visualViewport` / `Keyboard` plugin to anchor the Markdown shortcut bar directly above the virtual keyboard (IME) and ensure `scrollIntoView` on the cursor line.
