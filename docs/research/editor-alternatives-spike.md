# Spike Report: TanStack Markdown, TanStack Highlight, BlockNote, and Milkdown (Issue #1)

> **Context:** [Issue #1 — Future spike: evaluate TanStack Markdown, Highlights, and block editors (e.g., BlockNote)](https://github.com/DevAntonioJorge/razorbill/issues/1) · [ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md) · [ADR-0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md) · [Technical Spec razorbill v1](../spec/razorbill-v1.md)
> **Baseline:** CodeMirror 6 *Live Preview* + *Source* toggle (`spike/v1-validation`, commit `9e98260`, `spikes/04-cm6-editor/`).
> **Packages tested (December 2026):** `@tanstack/markdown@1.2.4`, `@tanstack/highlight@1.2.12`, `@blocknote/core@0.59.0`, `@blocknote/react@0.59.0`, `@milkdown/kit@7.28.1` (with `commonmark`, `gfm`, `frontmatter`), `@codemirror/*` (`view@6.44.5`, `lang-markdown@6.5.3`, `state@6.7.6`, `language@6.13.1`, `commands@6.11.2`, `@lezer/highlight@1.2.5`).
> **Method:** Measured locally with Bun `1.5.0` (Linux x64), `happy-dom` (for headless ProseMirror/BlockNote/Milkdown round-trips), `esbuild@0.28.2` minified ESM + `zlib.gzipSync` (level 6), using all 4 sample notes from `spikes/04-cm6-editor/src/sampleVault.ts` plus a 56-line `STRESS.md` fixture and synthetic 10 KB / 50 KB / 100 KB notes.

---

## 1. Comparison Table (Exit Criteria)

| Criterion | CodeMirror 6 (*Live Preview*, v1 baseline) | `@tanstack/markdown` + `@tanstack/highlight` | `@milkdown/kit` (`commonmark` + `gfm` + `frontmatter`) | `@blocknote/core` + `@blocknote/react` |
| :--- | :--- | :--- | :--- | :--- |
| **Role** | Editable Markdown buffer (source + inline decorations) | **One-way** Markdown parser/renderer + syntax highlighter (read/preview only) | WYSIWYG Markdown editor (ProseMirror + Remark) | WYSIWYG block editor (ProseMirror / Tiptap) |
| **License** | MIT | MIT | MIT | MPL-2.0 |
| **`.md` round-trip fidelity** | **Exact (100%)** — edits the raw text directly | **N/A (one-way)** — no `toMarkdown`/serializer; AST has no source offsets or style metadata | **Mostly clean, still lossy** — preserves `*`/`-` bullets, `_x_` vs `*x*`, `- [x]`, nested tasks, and (tuned) `---`; **escapes `[[` → `\[\[` and `[!NOTE]` → `\[!NOTE]`**, re-pads tables | **Very lossy** — escapes `[[Wikilinks]]`, `> [!NOTE]`, rewrites `-` → `*`, `_x_` → `*x*`, `---` → `***`, pads tables, adds `\` hard breaks, destroys raw YAML frontmatter |
| **ADR-0003 diff / 3-way merge safety** | **Safe** — single-line edit = `+1/-1` diff; disjoint edits merge **CLEAN** | **N/A** (does not write `.md` back to disk) | **Unsafe out of the box** — single-line edit on `Home.md` churns `+3/-3` (escaping `[[`) and causes a **false 3-way merge CONFLICT** | **Unsafe** — single-line edit on `Home.md` churns `+10/-10` raw (`+7/-7` even with frontmatter wrapper) and causes a **false 3-way merge CONFLICT** |
| **Frontmatter** | Preserved verbatim | `frontmatter: true` extracts `document.frontmatter` **verbatim** | **Preserved verbatim** via `@milkdown/kit/plugin/frontmatter` (destroyed without plugin) | Destroyed without manual strip/reattach (`---` → `***`, `# comment` → H1 heading, `[a, b]` → `\[a, b\]`) |
| **Wikilinks & Tags** | Handled via Lezer/CM6 decorations (`spikes/04-cm6-editor`) | **Clean** via ~40-line `MarkdownExtension` (`inlineParser` + `renderHtml`); auto-skips code blocks & inline code (6/6 wikilinks, 4/4 tags, 0 false positives) | **Tags survive**, **Wikilinks escaped** (`[[Note]]` → `\[\[Note]]`); requires custom `remark`/`mdast` plugins to round-trip unescaped | **Broken out of the box** — escapes `[[Note]]` to `\[\[Note\]\]` and `[[Note\|alias]]` to `\[\[Note\|alias\]\]`; requires custom ProseMirror nodes + custom parser/serializer |
| **Syntax highlighting** | Built-in via Lezer grammars (`@codemirror/language`) | **First-class** via `@tanstack/highlight` (80 tree-shakeable langs, sync, zero WASM, CSS vars, built-in `createTanStackMarkdownHighlighter` adapter) | Not included in core kit (`@milkdown/crepe` pulls in CodeMirror 6 + language-data, 10.2 MB unpacked) | Ships `@shikijs/types` / `prosemirror-highlight` peer integration (extra bundle cost for grammars/WASM) |
| **Performance (100 KB / 4,511 lines)** | Viewport-virtualized editing (fast incremental updates) | **8.1 ms** parse · **3.1 ms** HTML · **3.9 ms** highlighted HTML | **300 ms** median / **396 ms** p95 round-trip (`happy-dom`) | **498 ms** median / **579 ms** p95 round-trip (`happy-dom`) |
| **Mobile IME (Android WebView)** | Known edge cases (`EditContext` scrolling, third-party dictation/swipe keyboards), actively patched in `@codemirror/view`; single flat text model stays closest to Android `InputConnection` | Read-only (no IME surface) | Inherits ProseMirror `contenteditable` IME quirks (composition drops/duplicates on Gboard/Samsung, WebView viewport resizing) | Inherits ProseMirror `contenteditable` IME quirks: composition interrupting suggestion/slash menus, Samsung/regional keyboard duplicate newlines, virtual keyboard/viewport overlap in WebView |
| **Bundle size (min + gzip, ESM)** | **497.5 kB raw / 170.8 kB gzip** (matches Spike 4 `~181 kB gzip` app build) | **31.1 kB raw / 12.2 kB gzip** combined (`parser` 5.1 kB + `html` 1.8 kB + `highlight` core 1.8 kB + 5 langs & adapter ~3.9 kB) | **509.9 kB raw / 158.4 kB gzip** (`+0.3 kB` CSS) · **162.1 kB gzip** with `history`, `listener`, `trailing`, `utils` | **Core only:** 638.7 kB raw / **204.3 kB gzip** · **Core + React (default import):** 5,964 kB raw / **1,414.3 kB gzip** + 6.5 kB CSS gzip *(see §3.4)* |

---

## 2. Recommendation

1. **Stay on CodeMirror 6 (`packages/editor`)** as the editing engine for v1 and v2. Real `.md` files on disk ([ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md)) and line-based 3-way merge ([ADR-0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md)) require **exact, minimal-diff text edits**, which CodeMirror 6 guarantees natively.
2. **Adopt `@tanstack/markdown` + `@tanstack/highlight` for read-only rendering** (optional post-v1 enhancement: *Split Preview* pane, Read Mode, or HTML export), replacing the hand-rolled regex `preview.ts` from Spike 4. Total cost is **12.2 kB gzip** (with 5 languages), zero runtime deps, verbatim frontmatter extraction, and sub-4 ms highlighted rendering on 100 KB notes.
3. **If a WYSIWYG Markdown editor is ever revisited in v2, evaluate Milkdown (`@milkdown/kit`) — not BlockNote.** Milkdown is MIT-licensed, **~9× smaller** than BlockNote+React (`162 kB` vs `1,414 kB` gzip, without dragging in `@milkdown/crepe`'s Vue/KaTeX/Mermaid/CM6 payload), preserves frontmatter verbatim via `@milkdown/kit/plugin/frontmatter`, preserves per-node `*`/`-` bullets and `_`/`*` emphasis, and runs ~1.7× faster. However, it still requires **custom `remark` plugins** to stop escaping `[[Wikilinks]]` and `> [!NOTE]` callouts and compact table formatting, plus real Android WebView IME validation — and even then, ProseMirror serialization remains ~37× slower than `@tanstack/markdown` on 100 KB notes.
4. **Do not adopt BlockNote** for `.md` files on disk. Even with custom frontmatter stripping and custom Wikilink/Callout schemas, any external edit from VS Code, Obsidian, or Git reintroduces formatting normalization churn and unnecessary **Conflict Copies**. If a Notion-style block UX is ever revisited, it would require either a local-first database/CRDT architecture (contradicting ADR-0001/ADR-0003) or a custom lossless CST editor layer.

---

## 3. Detailed Findings

### 3.1 BlockNote Round-Trip & ADR-0003 3-Way Merge Failures

Tested with `editor.tryParseMarkdownToBlocks()` → `editor.blocksToMarkdownLossy()` on `BlockNoteEditor.create()`:

| Note | Lines | Raw (`+` / `-` / `=`) | With manual frontmatter wrapper (`+` / `-` / `=`) | Exact? | Idempotent (2nd pass)? |
| :--- | ---: | :--- | :--- | :---: | :---: |
| `Home.md` | 27 | `+9 / -9 / =18` | `+6 / -6 / =21` | `false` | `true` |
| `docs/Sync Protocol.md` | 14 | `+4 / -4 / =10` | `+4 / -4 / =10` | `false` | `true` |
| `Editor Spike.md` | 14 | `+1 / -1 / =13` | `+1 / -1 / =13` | `false` | `true` |
| `journal/Daily Log.md` | 9 | `+3 / -3 / =6` | `+3 / -3 / =6` | `false` | `true` |
| `STRESS.md` | 56 | `+25 / -21 / =35` | `+12 / -13 / =43` | `false` | `true` |

Key destructive rewrites observed on untouched lines:
- **Wikilinks escaped:** `[[Sync Protocol|Protocolo]]` → `\[\[Sync Protocol|Protocolo\]\]`, `[[ADR-0001#Consequences|Consequências]]` → `\[\[ADR-0001#Consequences|Consequências\]\]`.
- **Obsidian callouts escaped:** `> [!NOTE] Custom Obsidian-style callout` → `> \[!NOTE\] Custom Obsidian-style callout\`.
- **YAML frontmatter corrupted (raw mode):** `---` delimiters turned into `***`, `# YAML comment that must survive` parsed as an H1 heading, `[arch, editor, sync]` escaped to `\[arch, editor, sync\]`, list items converted to `*`, and soft line breaks suffixed with `\`.
- **Formatting normalization:** `-` / `- [x]` bullets rewritten to `*` / `* [x]`, `_italic_` rewritten to `*italic*`, `---` rewritten to `***`, tables space-padded to fixed column widths.
- **Code fences & inline code:** protected (fenced `[[Foo]] #bar` and inline `` `inline [[not-a-link]] #not-a-tag` `` survived untouched).

**Simulated ADR-0003 line-based 3-way merge (disjoint 1-line edits on two devices):**

| Scenario | Local diff vs base | 3-way merge result |
| :--- | :--- | :--- |
| `Home.md` · CM6 vs CM6 | `+1 / -1` lines | **CLEAN** |
| `Home.md` · BlockNote (raw) vs CM6 | `+10 / -10` lines | **CONFLICT (1 hunk, 2 lines → Conflict Copy)** |
| `Home.md` · BlockNote (fm-wrap) vs CM6 | `+7 / -7` lines | **CONFLICT (1 hunk, 2 lines → Conflict Copy)** |
| `STRESS.md` · CM6 vs CM6 | `+1 / -1` lines | **CLEAN** |
| `STRESS.md` · BlockNote (raw) vs CM6 | `+26 / -22` lines | CLEAN *(only because Device A edited inside the code fence)* |
| `STRESS.md` · BlockNote (fm-wrap) vs CM6 | `+13 / -14` lines | CLEAN *(same caveat)* |
| `STRESS.md` (pre-normalized base) · BlockNote (fm-wrap) vs CM6 | `+1 / -1` lines | **CLEAN** |

> **Nuance:** Once a file has already been saved once by BlockNote (pre-normalized base), subsequent edits are idempotent (`+1/-1`). However, because [ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md) explicitly allows external edits on desktop (VS Code, terminal, Git, Obsidian), every external edit using `-` bullets, `[[Wikilinks]]`, `_italic_`, or compact tables triggers re-normalization churn again.

### 3.2 Milkdown (`@milkdown/kit@7.28.1`) Round-Trip & 3-Way Merge

Tested with `commonmark` + `gfm` + `@milkdown/kit/plugin/frontmatter`, both with default `remark-stringify` options and tuned (`{ bullet: "-", fences: true, rule: "-", listItemIndent: "one" }`):

| Note | Lines | Default (`+` / `-` / `=`) | Tuned (`+` / `-` / `=`) | Exact? | Idempotent? |
| :--- | ---: | :--- | :--- | :---: | :---: |
| `Home.md` | 27 | `+2 / -2 / =25` | `+2 / -2 / =25` | `false` | `true` |
| `docs/Sync Protocol.md` | 14 | `+3 / -3 / =11` | `+3 / -3 / =11` | `false` | `true` |
| `Editor Spike.md` | 14 | `+2 / -2 / =12` | `+2 / -2 / =12` | `false` | `true` |
| `journal/Daily Log.md` | 9 | `+2 / -2 / =7` | `+2 / -2 / =7` | `false` | `true` |
| `STRESS.md` | 56 | `+9 / -9 / =47` | `+8 / -8 / =48` | `false` | `true` |

What Milkdown gets right (unlike BlockNote):
- **Frontmatter preserved verbatim** with `@milkdown/kit/plugin/frontmatter` (YAML comments, quotes, nested arrays intact; destroyed if the plugin is omitted).
- **Per-node style preservation:** `*` vs `-` bullet markers and `_italic_` vs `*italic*` emphasis survive round-tripping in both Default and Tuned modes.
- **Task lists & nested subtasks:** `- [x]`, `- [ ]`, and indented subtasks survive intact.
- **Rule delimiter:** `---` turns into `***` by default, preserved as `---` when `remarkStringifyOptionsCtx.rule = "-"`.

What still breaks out of the box:
- **Opening wikilink brackets escaped by `remark-stringify`:** `[[Sync Protocol|Protocolo de Sync]]` → `\[\[Sync Protocol|Protocolo de Sync]]`, `[[ADR-0001#Consequences|Consequências]]` → `\[\[ADR-0001#Consequences|Consequências]]`.
- **Obsidian callouts escaped:** `> [!NOTE] Custom Obsidian-style callout` → `> \[!NOTE] Custom Obsidian-style callout`.
- **Tables re-padded:** alignment markers and cells are space-padded (`| Feature    |  CM6  | BlockNote |`).
- **ADR-0003 3-way merge (`Home.md`, disjoint 1-line edits):** Milkdown (both Default and Tuned) vs CM6 produced `+3/-3` local diff and **CONFLICT (1 hunk, 1 line → Conflict Copy)** because line 20 escaped `[[Sync Protocol]]`. On a pre-normalized base, churn drops to `+1/-1` (**CLEAN**).

### 3.3 TanStack Markdown & TanStack Highlight

- **Architecture:** `@tanstack/markdown@1.2.4` exposes `parseMarkdown`, `renderHtml`, `renderBlock`, `renderInline`, `renderDocument`, `@tanstack/markdown/react`, and `@tanstack/markdown/octane`. It is explicitly **unidirectional** (`markdown -> AST -> HTML/React/Octane`) with no `toMarkdown()` serializer and no source positions/offsets on AST nodes (`"position" in node === false`).
- **Frontmatter:** Passing `{ frontmatter: true }` populates `document.frontmatter` verbatim (`exact match: true` on `STRESS.md`, including comments and nested YAML).
- **Extension API:** `MarkdownExtension` supports `inlineParser` (with `markers` fast-skip) and `renderHtml`. A ~40-line spike extension parsed `[[Note]]`, `[[Note|alias]]`, `[[Note#Heading|alias]]`, and `#tag` (including `#mobile/android` and `#v2-spike`) while ignoring code fences and inline code.
- **Highlighting:** `@tanstack/highlight@1.2.12` ships **80 tree-shakeable language modules** (`ts`, `js`, `json`, `shell`, `markdown`, `mermaid`, `sql`, `rust`, `yaml`, etc.), runs synchronously with zero WASM, emits semantic `th-*` CSS classes themed via CSS variables, and provides `createTanStackMarkdownHighlighter(highlighter)` under `@tanstack/highlight/markdown`.
- **Single-language note:** `ts.js` (0.2 kB) and `js.js` (0.3 kB) share minimal definitions; `shell.js` is 1.2 kB gzip and `markdown.js` is 0.8 kB gzip. Core + 5 languages + markdown adapter totals **13.9 kB raw / 5.7 kB gzip**.

### 3.4 Bundle Breakdown (esbuild minified ESM, gzip level 6)

| Entrypoint | Raw (kB) | Gzip (kB) | CSS Gzip |
| :--- | ---: | ---: | ---: |
| `@tanstack/markdown/parser` | 12.0 | 5.1 | — |
| `@tanstack/markdown` (`parser` + `html`) | 17.1 | 6.9 | — |
| `@tanstack/markdown/react` (`react` external) | 17.1 | 6.9 | — |
| `@tanstack/highlight/core` (0 languages) | 3.7 | 1.8 | — |
| `@tanstack/highlight` (core + 5 langs + `markdown` adapter) | 13.9 | 5.7 | — |
| **TanStack MD + Highlight (5 langs, HTML)** | **31.1** | **12.2** | — |
| `@milkdown/kit` (`core` + `commonmark`) | 404.4 | 125.3 | — |
| `@milkdown/kit` (`core` + `commonmark` + `gfm` + `frontmatter`) | 509.9 | 158.4 | 0.3 kB |
| **Milkdown kit** (+ `history`, `listener`, `trailing`, `utils`) | **520.5** | **162.1** | **0.3 kB** |
| **CodeMirror 6** (v1 baseline deps) | **497.5** | **170.8** | — |
| `@blocknote/core` (headless, `yjs` external) | 638.7 | 204.3 | — |
| `@blocknote/core` + `@blocknote/react` (`react`/`yjs` external) | 5,964.0 | 1,414.3 | 6.5 kB |

> **Notes:**
> - `@blocknote/react` eagerly pulls in ~25 locale bundles (`ar`, `fa`, `he`, `sk`, `uk`, `hr`, `is`, `ru`, `uz`, etc., 158–257 kB each before minify) plus `@floating-ui/react`. Even headless `@blocknote/core` is **204.3 kB gzip** — still **+33.5 kB gzip heavier than CodeMirror 6**.
> - `@milkdown/crepe@7.28.1` (not bundled above) is **10.2 MB unpacked** because it depends on `vue`, `katex`, `mermaid`, `codemirror`, and `@codemirror/language-data`; `@milkdown/kit` stays lean at **162.1 kB gzip**.

### 3.5 Performance Benchmarks (median / p95)

| Fixture | `@tanstack/markdown` parse | `renderHtml` | `renderHtml` + highlight | `@milkdown/kit` round-trip (`happy-dom`) | `@blocknote` round-trip (`happy-dom`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `1.2 KB` (56 lines, 50 runs) | 0.32 ms / 0.85 ms | 0.07 ms / 0.31 ms | 0.16 ms / 0.49 ms | 3.91 ms / 9.22 ms | 9.34 ms / 23.12 ms |
| `10.2 KB` (461 lines, 50 runs) | 0.87 ms / 2.69 ms | 0.28 ms / 0.79 ms | 0.46 ms / 1.09 ms | 29.83 ms / 45.39 ms | 48.76 ms / 103.65 ms |
| `50.4 KB` (2,261 lines, 50 runs) | 3.47 ms / 8.10 ms | 1.24 ms / 5.47 ms | 1.64 ms / 13.03 ms | 149.65 ms / 195.70 ms | 221.28 ms / 264.38 ms |
| `100.6 KB` (4,511 lines, 10 runs) | 8.11 ms / 83.03 ms | 3.12 ms / 3.87 ms | 3.94 ms / 87.84 ms | 299.98 ms / 395.90 ms | 498.07 ms / 578.53 ms |

### 3.6 Primary Sources

- `@tanstack/markdown` (`1.2.4`): [TanStack/markdown](https://github.com/TanStack/markdown) · [tanstack.com/markdown](https://tanstack.com/markdown) · shipped `dist/types.d.ts`, `dist/parser.d.ts`, `dist/html.d.ts`
- `@tanstack/highlight` (`1.2.12`): [TanStack/highlight](https://github.com/TanStack/highlight) · [tanstack.com/highlight](https://tanstack.com/highlight) · shipped `dist/markdown.d.ts`, `dist/languages/*`
- `@milkdown/kit` (`7.28.1`): [Milkdown/milkdown](https://github.com/Milkdown/milkdown) · [milkdown.dev frontmatter plugin](https://milkdown.dev/docs/plugin/frontmatter) · npm package `@milkdown/kit@7.28.1` / `@milkdown/crepe@7.28.1`
- `@blocknote/core` / `@blocknote/react` (`0.59.0`): [TypeCellOS/BlockNote](https://github.com/TypeCellOS/BlockNote) · [blocknotejs.org Markdown docs](https://www.blocknotejs.org/docs/features/export/converting-blocks) · shipped `types/src/editor/BlockNoteEditor.d.ts`, `types/src/editor/managers/ExportManager.d.ts`
- Mobile IME / Android WebView trackers: [codemirror/dev issues](https://github.com/codemirror/dev/issues) · [discuss.codemirror.net](https://discuss.codemirror.net) · [TypeCellOS/BlockNote issues](https://github.com/TypeCellOS/BlockNote/issues)

---

## 4. Open / Follow-up Validation

- **Real Android WebView IME testing** was not run on physical hardware in this spike; validate CodeMirror 6 *Live Preview* with Gboard and Samsung Keyboard on a real Android device during v1 implementation (as already noted in [docs/spec/razorbill-v1.md](../spec/razorbill-v1.md)).
- When implementing the optional *Split Preview* or HTML export pane in `packages/editor` / `packages/ui`, consider swapping regex rendering for `@tanstack/markdown` + `@tanstack/highlight` using the `MarkdownExtension` pattern validated here.
