# Spike Report: React Compiler in `packages/ui` and `packages/editor` (Issue #3)

> **Context:** [Issue #3 — Future spike: evaluate React Compiler in packages/ui and packages/editor (CodeMirror 6)](https://github.com/DevAntonioJorge/razorbill/issues/3) · [ADR-0005](../adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md) · [Technical Spec razorbill v1](../spec/razorbill-v1.md)
> **Toolchain baseline:** `vite-plus@1.12.0` (`vite@8.4.5` / `rolldown@1.5.1` / `oxlint@1.99.0`), `react@19.3.1` (includes `react/compiler-runtime`), `bun@1.5.0`, `typescript@7.1.2`.
> **Packages tested (December 2026):** `@vitejs/plugin-react@6.4.0`, `oxc-transform-react@0.164.0`, `@rolldown/plugin-babel@0.3.2`, `@babel/core@7.29.21`, `babel-plugin-react-compiler@1.0.0`, `@codemirror/*` (`view@6.44.5`, `lang-markdown@6.5.3`, `state@6.7.6`, `language@6.13.1`, `commands@6.11.2`), `@base-ui/react@1.10.0`, `class-variance-authority@0.7.1`, `lucide-react@1.96.0`, `zustand@5.1.1`, `happy-dom@20.14.6`.
> **Method:** Ran a throwaway 34-file Vite 8.4.5 spike app outside the repo (preserving `packages/ui` and `packages/editor` untouched), reusing the real `createLivePreviewExtension` and `sampleVault.ts` from `spike/v1-validation:spikes/04-cm6-editor/`, 5 CodeMirror 6 React wrapper variants, and 24 UI components mirroring Razorbill's stack. Compared `oxc-transform-react` vs `babel-plugin-react-compiler` on coverage, diagnostics, `happy-dom` runtime behavior, `oxlint` coverage, dev-server transforms, and production build/bundle benchmarks (1 cold + 5 warm runs, gzip level 6).

---

## 1. Summary Table

| Criterion | Baseline (`react()` only) | Native Rust RC (`react({ compiler: true })`) | Babel RC (`@rolldown/plugin-babel` + `reactCompilerPreset()`) | Babel RC (filtered `/\.[tj]sx$/`) |
| :--- | :--- | :--- | :--- | :--- |
| **Underlying compiler** | None (Oxc JSX + Fast Refresh) | `oxc-transform-react@0.164.0` (**experimental**) | `babel-plugin-react-compiler@1.0.0` (stable 1.0) | `babel-plugin-react-compiler@1.0.0` (stable 1.0) |
| **Extra devDependencies** | `@vitejs/plugin-react` | `+ oxc-transform-react` (1 pkg) | `+ @rolldown/plugin-babel`, `@babel/core`, `babel-plugin-react-compiler` (+ `@types/babel__core` for TS) | Same as default Babel RC |
| **Per-file compile (34 files)** | — | **25.95 ms total (`0.76 ms/file`)** | 677.11 ms total (`19.91 ms/file`, **26.1× slower**) | — |
| **Warm prod build median (5 runs)** | **276 ms** (224–459) | **320 ms** (251–401, **+44 ms / +15.9%**) | **561 ms** (509–725, **+285 ms / +103.4%**) | **605 ms** (466–714, **+329 ms / +119.4%**) |
| **Cold prod build (1st run)** | 755 ms *(OS/cache cold)* | 242 ms | 1,114 ms | 513 ms |
| **JS bundle (raw / gzip)** | **801.90 kB / 265.74 kB** | 814.19 kB / 269.37 kB (**+12.29 / +3.63 kB**) | 813.68 kB / 269.15 kB (**+11.78 / +3.42 kB**) | 813.68 kB / 269.15 kB (**+11.78 / +3.42 kB**) |
| **Dev Fast Refresh + compiler** | Fast Refresh only | Both active (`compiler=true`, `fastRefresh=true`) | Supported via `@rolldown/plugin-babel` | Supported |
| **CM6 clean wrapper runtime tests** | 9/9 PASS | 9/9 PASS (`_c` active, 26 slots) | 9/9 PASS (`_c` active) | 9/9 PASS (`_c` active) |
| **`eslint-disable` opt-out parity** | N/A | **Diverges** — still compiles (`_c=true`) in `0.164.0` | **Opt-out** (`CompileError`, `_c=false`) | Opt-out |
| **Separate runtime package needed?** | No | No (`react@19.3.1` exports `react/compiler-runtime`) | No | No |

> **Note on `memo_cache_sentinel` in baseline:** `react-dom@19.3.1` already ships `memo_cache_sentinel` in `react-dom-client.production.js`, so enabling the React Compiler adds **no separate runtime dependency** — only the compiled `_c()` cache slots (~`+3.4–3.6 kB gzip` across 25 compiled components).

---

## 2. Recommendation

1. **Keep React Compiler disabled during initial v1 UI implementation (no change to [ADR-0005](../adr/0005-toolchain-vite-plus-bun-and-architecture-conventions.md) today).**
   - `packages/ui` and `packages/editor` are still early scaffolds (`index.ts` only).
   - Enabling the stable **Babel 1.0** path today adds 3–4 devDependencies and **doubles warm Vite 8 builds (`+103.4%`)** for zero measured runtime need yet.
   - Enabling the **native Rust (`oxc-transform-react@0.164.0`)** path today is fast (`+15.9%` build, `0.76 ms/file`), but it is explicitly marked **experimental** by both `@vitejs/plugin-react` and `oxc-transform-react`, and this spike confirmed a real parity gap (`eslintSuppressionRules` opt-outs ignored across all 6 comment placements tested).
2. **Long-term target: adopt `react({ compiler: true })` (`oxc-transform-react`) once it exits experimental status and fixes `eslintSuppressionRules` parity.** At `+44 ms` build overhead and `0.76 ms/file`, it fits Razorbill's Vite+/Oxc stack far better than reintroducing Babel into a Rolldown build. Re-evaluate Babel 1.0 only if real profiling on `packages/ui` shows render bottlenecks after v1 stabilizes.
3. **Rule & test recommendations:**
   - **Enable now (zero build cost):** the remaining React Compiler–compatible `oxlint@1.99.0` rules already bundled in `vite-plus@1.12.0` (`react/preserve-manual-memoization`, `react/use-memo`, `react/void-use-memo`, `react/set-state-in-render`, `react/globals`, `react/error-boundaries`, `react/incompatible-library`).
   - **Do NOT add `no-manual-memo` before enabling the compiler transform:** banning `useMemo`/`useCallback` without automatic memoization removes valid escape hatches with no replacement.
   - **DO add a `reactCompilerCoverage.test.ts` test *when* enabling the compiler:** this spike empirically confirmed that `oxlint@1.99.0` does **not** report `try ... finally` bailouts (`MarkdownEditorTryCatch.tsx`), whereas `oxc-transform-react`'s `reportCompilationOutcomes: true` API catches every `compiled` / `bailout` / `skipped` / `optedOut` function at `0.76 ms/file`.
   - **Consider `no-hookless-use-function` only if adopted alongside the compiler** (both compilers silently ignore hookless `use*` helpers like `useFormatLabel.ts`).

---

## 3. Detailed Findings

### 3.1 Vite+ / Rolldown / `@vitejs/plugin-react@6.4.0` Integration

- **Breaking change from older Vite setups:** `@vitejs/plugin-react@6` dropped its bundled Babel pipeline in favor of Oxc. Passing `react({ babel: { plugins: [...] } })` no longer runs the compiler.
- **Two supported paths in Vite 8.4.5:**
  1. **Experimental Rust path:** `npm install -D oxc-transform-react` + `react({ compiler: true })` (supports `logDiagnostics: true` for recoverable diagnostics). Dev server check confirmed both `react/compiler-runtime` and Fast Refresh (`$RefreshReg$`) emit cleanly together on `.tsx` modules.
  2. **Stable Babel path:** `npm install -D @rolldown/plugin-babel @babel/core babel-plugin-react-compiler` + `babel({ presets: [reactCompilerPreset()] })`.
- **Default `reactCompilerPreset()` filter:**
  ```json
  { "rolldown": { "filter": { "code": "/forwardRef|memo|\\b(?:[A-Z]|use[A-Z0-9])/" } } }
  ```
  Because capitalized identifiers match pure imperative TypeScript files, Babel still parsed `livePreview.ts` (`19.58 ms` wasted, `0` compiled functions) for references like `EditorView`, `WidgetType`, and `RangeSetBuilder`. Filtering to `/\.[tj]sx$/` avoids pure `.ts` files, though in our 34-file spike (27 `.tsx` files) build-time variance overlapped (`605 ms` vs `561 ms`). In the real monorepo, explicitly exclude `packages/core/**`, `packages/protocol/**`, and non-React `.ts` modules inside `packages/editor/**`.

### 3.2 CodeMirror 6 Wrapper Compatibility & Bailout Matrix

All 34 spike files produced **0 `_c` parity mismatches** between `babel-plugin-react-compiler@1.0.0` and `oxc-transform-react@0.164.0`: 25 compiled, 4 bailout/skip/opt-out, 5 untouched (pure `.ts` / store / `useFormatLabel.ts`).

| File / Pattern | Babel 1.0.0 | Oxc 0.164.0 | `oxlint@1.99.0` |
| :--- | :--- | :--- | :--- |
| `MarkdownEditorClean.tsx` (`useRef` for `EditorView`, `Compartment`, callbacks synced in `useEffect`, `view.composing` + `Annotation` guard) | **Compiled** (`_c=true`, `63.97 ms`) | **Compiled** (`_c=true`, `26` slots, `1.70 ms`) | Flags `exhaustive-effect-dependencies` / `exhaustive-deps` on mount effect (`[noteId]` omits initial `content`/`mode`) |
| `livePreview.ts` (`ViewPlugin.fromClass`, `WidgetType`, `Decoration.replace`, Lezer tree iteration) | Untouched (`19.58 ms`) | Untouched (`0.41 ms`) | Clean |
| `MarkdownEditorTryCatch.tsx` (`try ... catch ... finally` around `new EditorView()`) | **Bailout** (`Handle TryStatement with a finalizer ('finally') clause`) | **Bailout** (`[Advice]` severity, same message) | **Misses `finally` bailout** (only reports `set-state-in-effect`) |
| `MarkdownEditorRenderRefWrite.tsx` (`onChangeRef.current = onChange` in render) | **Bailout** (`Cannot access refs during render`) | **Bailout** (`[Error]`, same message) | **Caught** by `react(refs)` |
| `MarkdownEditorManualMemo.tsx` (`useMemo` omitting `options.mode`) | **Bailout** (`Existing memoization could not be preserved`) | **Bailout** (`[Error]`, `Found missing memoization dependencies`) | **Caught** by `react-hooks(exhaustive-deps)` |
| `MarkdownEditorUseNoMemo.tsx` (`"use no memo"` directive) | **Skip** (`Skipped due to '[object Object]' directive.`) | **Opted out** (`use no memo`) | Clean |
| `ui/useFormatLabel.ts` (hookless `use*` helper) | Ignored (`_c=false`) | Ignored (`_c=false`) | Clean (no built-in rule) |

### 3.3 Subtle Gotchas for Razorbill

1. **Silent opt-out via `exhaustive-deps` suppressions (Babel only):**
   - `MarkdownEditorClean.tsx` triggers `react(exhaustive-effect-dependencies)` (already enabled in root `vite.config.ts`) if the mount effect reads initial `content`/`mode` while only depending on `[noteId]`.
   - Suppressing it with `// eslint-disable-next-line react-hooks/exhaustive-deps` causes **`babel-plugin-react-compiler@1.0.0` to silently skip optimizing the whole component** (`CompileError: ... one or more React ESLint rules were disabled`).
   - **Recommended wrapper pattern:** mount/destroy via React `key={activeNoteId}` (or initialize via an effect reading from `callbacksRef`/initial-doc ref and reconfiguring via `Compartment` in separate effects) so neither `exhaustive-deps` nor React Compiler is fighting the mount effect.
2. **Confirmed `oxc-transform-react@0.164.0` suppression gap:**
   - Tested 6 placements (`eslint-disable-next-line` inside hook, before hook, block `/* eslint-disable */` before function, `oxlint-disable-next-line`, and explicit `eslintSuppressionRules: ["react-hooks/exhaustive-deps"]`). In **every** case `oxc-transform-react@0.164.0` still emitted `kind: "compiled"` (`_c=true`), contradicting its README and diverging from Babel 1.0.0.
3. **`oxlint` alone cannot guarantee zero bailouts:**
   - As in T3 Code's `reactCompilerCoverage.test.ts` rationale, `oxlint@1.99.0` did not flag `try ... finally` inside `MarkdownEditorTryCatch.tsx`, even though both Babel and Oxc bailed out on the entire component.
   - Note that `babel-plugin-react-compiler@1.0.0` also has a minor upstream message formatting bug on `"use no memo"` (`'[object Object]' directive`).
4. **Runtime verification (`happy-dom`):**
   - All 9 assertions passed identically across **baseline**, **Oxc-compiled**, and **Babel-compiled** bundles of `MarkdownEditorClean.tsx`:
     1. Initial mount + Live Preview widgets (`.cm-wikilink` rendered)
     2. CM6 doc edit emits exactly 1 `onChange` (no feedback loop)
     3. Re-render with new callbacks preserves `EditorView` and calls **new** `onChange` (no stale closure)
     4. External `content` prop update updates CM6 doc without re-firing `onChange`
     5. `live` → `source` → `live` toggle via `Compartment` preserves `EditorView`
     6. Clicking a rendered `WikilinkWidget` calls the **new** `onNavigate` callback (no stale closure)
     7. Switching `noteId` destroys the old `EditorView` and mounts a new one
     8. Synthetic `compositionstart` / `compositionupdate` / `compositionend` events propagate cleanly through `EditorView.domEventHandlers`
     9. Unmount clears the ref via callback and empties the host DOM

### 3.4 Build Benchmark Details (Vite 8.4.5 / Rolldown 1.5.1, Linux x64, Node 26.15.1)

Each configuration ran 1 cold build followed by 5 warm builds against the same 34-file app (all bundling `react`, `react-dom`, `@base-ui/react`, `class-variance-authority`, `lucide-react`, `zustand`, and `@codemirror/*`):

| Configuration | Cold (ms) | Warm Median (ms) | Min / Max (ms) | Raw JS (kB) | Gzip JS (kB) | Δ vs Baseline (median / gzip) |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| Baseline (`react()`) | 755 | 276 | 224 / 459 | 801.90 | 265.74 | — |
| `react({ compiler: true })` (`oxc-transform-react@0.164.0`) | 242 | 320 | 251 / 401 | 814.19 | 269.37 | `+44 ms (+15.9%)` / `+3.63 kB` |
| `react()` + `babel({ presets: [reactCompilerPreset()] })` | 1,114 | 561 | 509 / 725 | 813.68 | 269.15 | `+285 ms (+103.4%)` / `+3.42 kB` |
| `react()` + `babel` (filtered `/\.[tj]sx$/`) | 513 | 605 | 466 / 714 | 813.68 | 269.15 | `+329 ms (+119.4%)` / `+3.42 kB` |

> **Per-file standalone transform comparison (34 files):** `babel-plugin-react-compiler@1.0.0` = `677.11 ms` total (`19.91 ms/file`, e.g. `App.tsx` `235.51 ms`, `MarkdownEditorClean.tsx` `63.97 ms`, `livePreview.ts` `19.58 ms`) vs `oxc-transform-react@0.164.0` = `25.95 ms` total (`0.76 ms/file`, e.g. `App.tsx` `4.77 ms`, `MarkdownEditorClean.tsx` `1.70 ms`, `livePreview.ts` `0.41 ms`) — **26.1× faster**.

### 3.5 Primary Sources

- `@vitejs/plugin-react@6.4.0` README (`react({ compiler: true })`, `reactCompilerPreset`, `@rolldown/plugin-babel`)
- `oxc-transform-react@0.164.0` README & shipped `index.d.ts` (`CompilationOutcome`, `eslintSuppressionRules`, experimental warning)
- `babel-plugin-react-compiler@1.0.0` & React Compiler docs ([react.dev/reference/react-compiler/configuration](https://react.dev/reference/react-compiler/configuration))
- Oxlint React Compiler rules ([oxc.rs](https://oxc.rs/docs/guide/usage/linter/rules/react/only-export-components.html)) and local `vp lint --rules` (`oxlint@1.99.0`)
- T3 Code internals pattern (`pingdotgg/t3code`, `docs/internals/10_web-ui.md` — `reactCompilerCoverage.test.ts`, `no-manual-memo`, `no-hookless-use-function`)
- CodeMirror 6 wrapper & `livePreview.ts` baseline: branch `spike/v1-validation`, `spikes/04-cm6-editor/`

---

## 4. Open / Follow-up Validation

- **Real Android WebView IME testing** was **not** executed on physical hardware in this spike; `happy-dom` only validates event plumbing and wrapper lifecycle. When the Capacitor Android shell is running and if React Compiler is later enabled, verify PT-BR accents, swipe typing, dictation, backspace, and viewport resizing with Gboard and Samsung Keyboard both with and without `"use no memo"` on the CM6 wrapper.
- **Re-check `oxc-transform-react`** once it leaves experimental status: confirm `eslintSuppressionRules` parity with Babel 1.0, then consider enabling `react({ compiler: true })` + a `reactCompilerCoverage.test.ts` powered by `reportCompilationOutcomes: true` + `no-manual-memo` / `no-hookless-use-function`.
