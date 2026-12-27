// PROTOTYPE / THROWAWAY — Spike 4: CodeMirror 6 Live Preview vs Source+Preview vs Source Only
// Pure Vite + TS (no UI framework) so the editor decision is decoupled from UI stack choice.

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { createLivePreviewExtension } from "./livePreview";
import { renderMarkdownPreview } from "./preview";
import { INITIAL_NOTES, type SampleNote } from "./sampleVault";
import "./styles.css";

type EditorMode = "live" | "split" | "source";
const MODES: EditorMode[] = ["live", "split", "source"];

const notes = new Map<string, SampleNote>(INITIAL_NOTES.map((n) => [n.id, { ...n }]));
let activeNoteId = INITIAL_NOTES[0].id;
let activeTagFilter: string | null = null;
let imeEvents = 0;
let lastInputStart = 0;

function readInitialMode(): EditorMode {
  const param = new URLSearchParams(window.location.search).get("mode");
  if (param === "live" || param === "split" || param === "source") return param;
  return "live";
}

let currentMode: EditorMode = readInitialMode();

const modeCompartment = new Compartment();

const elStage = document.getElementById("editor-stage")!;
const elCmHost = document.getElementById("cm-host")!;
const elPreview = document.getElementById("preview-content")!;
const elNoteList = document.getElementById("note-list")!;
const elBacklinks = document.getElementById("backlink-list")!;
const elTagList = document.getElementById("tag-list")!;
const elNotePath = document.getElementById("active-note-path")!;
const elCursor = document.getElementById("diag-cursor")!;
const elIme = document.getElementById("diag-ime")!;
const elPaint = document.getElementById("diag-paint")!;
const elRawDrawer = document.getElementById("raw-drawer") as HTMLDetailsElement;
const elRawOutput = document.getElementById("raw-output")!;
const elToggleRaw = document.getElementById("toggle-raw")!;

function normalizeTarget(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.md$/, "");
}

function findNoteByTarget(target: string): SampleNote | undefined {
  const key = normalizeTarget(target);
  for (const n of notes.values()) {
    if (normalizeTarget(n.title) === key || normalizeTarget(n.path) === key) {
      return n;
    }
  }
  return undefined;
}

function extractLinksAndTags(md: string): { links: string[]; tags: string[] } {
  const links = new Set<string>();
  const tags = new Set<string>();

  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(md);
  let body = md;
  if (fm) {
    body = md.slice(fm[0].length);
    const inlineList = /tags:\s*\[([^\]]*)\]/i.exec(fm[1]);
    if (inlineList) {
      for (const p of inlineList[1].split(",")) {
        const clean = p.trim().toLowerCase();
        if (clean) tags.add(clean);
      }
    }
  }

  const scannable = body.replace(/```[\s\S]*?```|`[^`\n]+`/g, " ");
  for (const m of scannable.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)) {
    links.add(normalizeTarget(m[1]));
  }
  for (const m of scannable.matchAll(/(?:^|[\s,(])#([a-zA-Z][\w/-]*)/g)) {
    tags.add(m[1].toLowerCase());
  }
  return { links: [...links], tags: [...tags] };
}

function renderSidebar() {
  const allTags = new Set<string>();
  const backlinks: SampleNote[] = [];
  const active = notes.get(activeNoteId)!;
  const activeTitleKey = normalizeTarget(active.title);
  const activePathKey = normalizeTarget(active.path);

  const visibleNotes: SampleNote[] = [];
  for (const n of notes.values()) {
    const meta = extractLinksAndTags(n.content);
    for (const t of meta.tags) allTags.add(t);
    if (!activeTagFilter || meta.tags.includes(activeTagFilter)) {
      visibleNotes.push(n);
    }
    if (n.id !== active.id && (meta.links.includes(activeTitleKey) || meta.links.includes(activePathKey))) {
      backlinks.push(n);
    }
  }

  elNoteList.innerHTML = "";
  for (const n of visibleNotes) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = n.title;
    btn.className = n.id === activeNoteId ? "is-active" : "";
    btn.addEventListener("click", () => switchNote(n.id));
    li.appendChild(btn);
    elNoteList.appendChild(li);
  }

  elBacklinks.innerHTML = "";
  if (backlinks.length === 0) {
    const li = document.createElement("li");
    li.className = "nav-empty";
    li.textContent = "Nenhum backlink";
    elBacklinks.appendChild(li);
  } else {
    for (const b of backlinks) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = b.title;
      btn.addEventListener("click", () => switchNote(b.id));
      li.appendChild(btn);
      elBacklinks.appendChild(li);
    }
  }

  elTagList.innerHTML = "";
  for (const tag of [...allTags].sort()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = activeTagFilter === tag ? "tag-chip is-active" : "tag-chip";
    btn.textContent = `#${tag}`;
    btn.addEventListener("click", () => {
      activeTagFilter = activeTagFilter === tag ? null : tag;
      renderSidebar();
    });
    elTagList.appendChild(btn);
  }
}

function renderPreviewAndRaw(content: string) {
  elRawOutput.textContent = content;
  if (currentMode === "split") {
    elPreview.innerHTML = renderMarkdownPreview(content, (t) => findNoteByTarget(t) !== undefined);
  }
}

function modeExtension(mode: EditorMode) {
  if (mode === "live") {
    return createLivePreviewExtension({
      hasNote: (target) => findNoteByTarget(target) !== undefined,
      onNavigate: (target) => {
        const hit = findNoteByTarget(target);
        if (hit) switchNote(hit.id);
      },
    });
  }
  return [];
}

const view = new EditorView({
  state: EditorState.create({
    doc: notes.get(activeNoteId)!.content,
    extensions: [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      markdown(),
      EditorView.lineWrapping,
      modeCompartment.of(modeExtension(currentMode)),
      EditorView.domEventHandlers({
        beforeinput() {
          lastInputStart = performance.now();
        },
        compositionstart() {
          imeEvents++;
          elIme.textContent = `IME: ${imeEvents}`;
        },
        compositionupdate() {
          imeEvents++;
          elIme.textContent = `IME: ${imeEvents}`;
        },
        compositionend() {
          imeEvents++;
          elIme.textContent = `IME: ${imeEvents}`;
        },
      }),
      EditorView.updateListener.of((update) => {
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        elCursor.textContent = `Ln ${line.number}, Col ${head - line.from + 1}`;

        if (update.docChanged) {
          const text = update.state.doc.toString();
          notes.get(activeNoteId)!.content = text;
          renderPreviewAndRaw(text);
          renderSidebar();

          if (lastInputStart > 0) {
            const start = lastInputStart;
            lastInputStart = 0;
            requestAnimationFrame(() => {
              elPaint.textContent = `input: ${(performance.now() - start).toFixed(1)} ms`;
            });
          }
        }
      }),
    ],
  }),
  parent: elCmHost,
});

function switchNote(noteId: string) {
  const next = notes.get(noteId);
  if (!next) return;
  activeNoteId = noteId;
  elNotePath.textContent = next.path;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: next.content },
    selection: { anchor: 0 },
  });
  renderPreviewAndRaw(next.content);
  renderSidebar();
}

function setMode(mode: EditorMode) {
  currentMode = mode;
  elStage.className = `editor-stage mode-${mode}`;
  view.dispatch({
    effects: modeCompartment.reconfigure(modeExtension(mode)),
  });

  const url = new URL(window.location.href);
  url.searchParams.set("mode", mode);
  window.history.replaceState({}, "", url);

  for (const btn of document.querySelectorAll<HTMLButtonElement>(".mode-btn")) {
    btn.classList.toggle("is-active", btn.dataset.mode === mode);
  }

  renderPreviewAndRaw(view.state.doc.toString());
}

elPreview.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const linkBtn = target.closest<HTMLElement>("[data-wikilink]");
  if (linkBtn) {
    const hit = findNoteByTarget(linkBtn.dataset.wikilink ?? "");
    if (hit) switchNote(hit.id);
    return;
  }

  const checkbox = target.closest<HTMLInputElement>('input[type="checkbox"][data-line]');
  if (checkbox) {
    const lineIdx = Number(checkbox.dataset.line);
    const line = view.state.doc.line(lineIdx + 1);
    const updated = checkbox.checked
      ? line.text.replace("[ ]", "[x]")
      : line.text.replace(/\[[xX]\]/, "[ ]");
    view.dispatch({ changes: { from: line.from, to: line.to, insert: updated } });
  }
});

for (const btn of document.querySelectorAll<HTMLButtonElement>(".mode-btn")) {
  btn.addEventListener("click", () => setMode(btn.dataset.mode as EditorMode));
}

document.getElementById("mode-prev")!.addEventListener("click", () => {
  const idx = (MODES.indexOf(currentMode) - 1 + MODES.length) % MODES.length;
  setMode(MODES[idx]);
});

document.getElementById("mode-next")!.addEventListener("click", () => {
  const idx = (MODES.indexOf(currentMode) + 1) % MODES.length;
  setMode(MODES[idx]);
});

window.addEventListener("keydown", (e) => {
  const tag = (document.activeElement?.tagName ?? "").toLowerCase();
  const inEditor = document.activeElement?.closest(".cm-editor") !== null;
  if (inEditor || tag === "input" || tag === "textarea") return;
  if (e.key === "ArrowLeft") {
    const idx = (MODES.indexOf(currentMode) - 1 + MODES.length) % MODES.length;
    setMode(MODES[idx]);
  } else if (e.key === "ArrowRight") {
    const idx = (MODES.indexOf(currentMode) + 1) % MODES.length;
    setMode(MODES[idx]);
  }
});

elToggleRaw.addEventListener("click", () => {
  elRawDrawer.open = !elRawDrawer.open;
});

// Initial render
elNotePath.textContent = notes.get(activeNoteId)!.path;
setMode(currentMode);
renderSidebar();
