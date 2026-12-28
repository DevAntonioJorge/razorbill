# Visual Direction Explorations — `getdesign.md` (Issue #2)

> **Comparison page on Doop:** `https://doop.design/c/Mqsz66ZmmA?page=SwVaJJjcP6` (`Explorations (getdesign.md)`)
> **Spec source:** public catalog [`getdesign.md`](https://getdesign.md/) / [`VoltAgent/awesome-design-md`](https://github.com/VoltAgent/awesome-design-md)
> **Goal:** test 4 real systems on the same Desktop Live Preview screen (`arquitetura/protocolo-sync.md`, `1280×800`) **without** altering the current baseline ([razorbill-v1-design-system.md](./razorbill-v1-design-system.md)) until approved.

---

## 1. Candidates Tested

| Rank | Direction | Source | Doop Frame | Preview | Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1st** | **E3 · Cursor** | `design-md/cursor` | `nuMvZN5juj` | `https://doop.design/i/nuMvZN5juj.png?scale=2` | Warm stone (`#f7f7f4`), signal orange (`#f54e00`), `Plus Jakarta Sans`, semantic pastel tags |
| **2nd** | **E1 · Claude** | `design-md/claude` | `l-Z20vfBzn` | `https://doop.design/i/l-Z20vfBzn.png?scale=2` | Literary cream (`#faf9f5`), terracotta (`#cc785c`), `Lora`, quieter chrome |
| **3rd** | **E2 · Linear** | `design-md/linear.app` | `AVvdMBuJu_` | `https://doop.design/i/AVvdMBuJu_.png?scale=2` | Dark obsidian (`#010102`), surgical indigo (`#5e6ad2`), `Geist` + `Geist Mono` |
| **4th** | **E4 · GitBook** | `design-md/gitbook` | `DZZEPE54O0` | `https://doop.design/i/DZZEPE54O0.png?scale=2` | Pure white (`#ffffff`), `#1c1917` pills, rare ember (`#fe551b`), `DM Sans` |

*All 4 frames passed `inspect_frame` with `problemCount: 0`.*

---

## 2. Direct Comparison for `razorbill v1`

| Criterion | Baseline (`Archival Paper & Cobalt`) | E3 · Cursor | E1 · Claude | E2 · Linear | E4 · GitBook |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Comfort in long sessions** | High (`#f8f7f4` / `#141518`) | High (`#f7f7f4`) | Very high (`#faf9f5`) | Medium (`#010102` causes halation/OLED smear) | Low (pure `#ffffff` causes fatigue) |
| **Chrome calmness** | High | Good (colored tags mildly distracting) | **Best** | Very good (dark) | Weak (4 black `#1c1917` pills) |
| **Wikilink vs missing** | **Very clear** (cobalt vs red) | Good (orange vs crimson) | **Weak** (terracotta vs brick look similar) | **Best hue contrast** (indigo vs coral) | Moderate (crisp dashed underline) |
| **Prose + code + checklist** | Good (serif `Source Serif 4`) | **Best** (`Plus Jakarta Sans`) | Good, though serif clashes with inline code | Very good (`Geist`) | Very good (`DM Sans`) |
| **Status semantics (Sync/Conflict)** | Strong (green/amber/red) | Strong (emerald green) | Good (green + amber) | Good (green dot; dim metadata) | Weak (black dot; peach conflict) |

---

## 3. Synthesis & Evolution Opportunities

The current baseline (**Archival Paper & Cobalt Ink**) already combines what each reference does best — a warm glare-free background, dark mode without OLED smear (`#141518`), and immediate separation between `[[Existing Wikilink]]` (cobalt) and `[[missing]]` (dashed red).

**Concrete ideas from the test worth considering:**
1. **From `E3 · Cursor`:** evaluate **`Plus Jakarta Sans` / `Geist`** as the default for the Note body in technical Vaults (keeping `Source Serif 4` as an editorial/reading option), and soften orange/red in favor of a single accent.
2. **From `E1 · Claude`:** keep the chrome ultra-discreet with subtle warm borders, avoiding heavy dark solid buttons/pills scattered across the shell.
3. **From `E2 · Linear`:** in dark mode, preserve fine hairlines and raise contrast for metadata (`r38`, `§ Phase 2`) and indigo/cobalt links.
4. **Avoid from `E4 · GitBook`:** heavy `#1c1917` pills and neutralizing the sync indicator color.
