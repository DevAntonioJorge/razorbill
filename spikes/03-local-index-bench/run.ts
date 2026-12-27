// PROTOTYPE / THROWAWAY — Spike 3: Local Vault Index Benchmark
// Question: Can a pure TypeScript in-memory index (wikilinks, backlinks, tags,
// inverted token search) handle 2,000–5,000 Notas with imperceptible latency
// across both Electron and Android Capacitor WebView without native SQLite?

interface ParsedNote {
  noteId: string;
  path: string;
  title: string;
  body: string;
  outgoingLinks: string[]; // normalized target keys
  tags: string[];
  titleTokens: string[];
  bodyTokens: string[];
}

interface SearchHit {
  noteId: string;
  path: string;
  title: string;
  score: number;
}

const FENCE_RE = /```[\s\S]*?```|`[^`\n]+`/g;
const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const INLINE_TAG_RE = /(?:^|[\s,(])#([a-zA-Z][\w/-]*)/g;
const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?/;
const TOKEN_RE = /[a-zA-ZÀ-ÿ0-9]{2,}/g;

function normalizeKey(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\.md$/, "")
    .replace(/\\/g, "/");
}

function titleFromPath(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

function tokenize(text: string): string[] {
  const seen = new Set<string>();
  const lower = text.toLowerCase();
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(lower)) !== null) {
    seen.add(m[0]);
  }
  return [...seen];
}

function parseMarkdown(noteId: string, path: string, raw: string): ParsedNote {
  let frontmatter = "";
  let body = raw;
  const fm = FRONTMATTER_RE.exec(raw);
  if (fm) {
    frontmatter = fm[1];
    body = raw.slice(fm[0].length);
  }

  const tagSet = new Set<string>();
  if (frontmatter) {
    const inlineList = /tags:\s*\[([^\]]*)\]/i.exec(frontmatter);
    if (inlineList) {
      for (const part of inlineList[1].split(",")) {
        const clean = part.trim().replace(/^['"]|['"]$/g, "").replace(/^#/, "").toLowerCase();
        if (clean) tagSet.add(clean);
      }
    }
    const yamlList = /tags:\s*\n((?:\s*-\s*.+\n?)+)/i.exec(frontmatter);
    if (yamlList) {
      for (const line of yamlList[1].split("\n")) {
        const clean = line.replace(/^\s*-\s*/, "").trim().replace(/^['"]|['"]$/g, "").replace(/^#/, "").toLowerCase();
        if (clean) tagSet.add(clean);
      }
    }
  }

  // Strip fenced and inline code before scanning wikilinks and inline tags
  const scannable = body.replace(FENCE_RE, " ");

  const linkSet = new Set<string>();
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(scannable)) !== null) {
    linkSet.add(normalizeKey(m[1]));
  }

  INLINE_TAG_RE.lastIndex = 0;
  while ((m = INLINE_TAG_RE.exec(scannable)) !== null) {
    tagSet.add(m[1].toLowerCase());
  }

  const title = titleFromPath(path);
  return {
    noteId,
    path,
    title,
    body,
    outgoingLinks: [...linkSet],
    tags: [...tagSet],
    titleTokens: tokenize(title),
    bodyTokens: tokenize(body),
  };
}

class LocalVaultIndex {
  private notes = new Map<string, ParsedNote>();
  private keyToIds = new Map<string, Set<string>>();
  private backlinks = new Map<string, Set<string>>();
  private tagIndex = new Map<string, Set<string>>();
  private titleInverted = new Map<string, Set<string>>();
  private bodyInverted = new Map<string, Set<string>>();

  private addToMap(map: Map<string, Set<string>>, key: string, id: string) {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(id);
  }

  private removeFromMap(map: Map<string, Set<string>>, key: string, id: string) {
    const set = map.get(key);
    if (!set) return;
    set.delete(id);
    if (set.size === 0) map.delete(key);
  }

  upsert(noteId: string, path: string, raw: string): void {
    this.remove(noteId);
    const parsed = parseMarkdown(noteId, path, raw);
    this.notes.set(noteId, parsed);

    this.addToMap(this.keyToIds, normalizeKey(path), noteId);
    this.addToMap(this.keyToIds, normalizeKey(parsed.title), noteId);

    for (const target of parsed.outgoingLinks) {
      this.addToMap(this.backlinks, target, noteId);
    }
    for (const tag of parsed.tags) {
      this.addToMap(this.tagIndex, tag, noteId);
    }
    for (const tok of parsed.titleTokens) {
      this.addToMap(this.titleInverted, tok, noteId);
    }
    for (const tok of parsed.bodyTokens) {
      this.addToMap(this.bodyInverted, tok, noteId);
    }
  }

  remove(noteId: string): void {
    const prev = this.notes.get(noteId);
    if (!prev) return;
    this.removeFromMap(this.keyToIds, normalizeKey(prev.path), noteId);
    this.removeFromMap(this.keyToIds, normalizeKey(prev.title), noteId);
    for (const target of prev.outgoingLinks) this.removeFromMap(this.backlinks, target, noteId);
    for (const tag of prev.tags) this.removeFromMap(this.tagIndex, tag, noteId);
    for (const tok of prev.titleTokens) this.removeFromMap(this.titleInverted, tok, noteId);
    for (const tok of prev.bodyTokens) this.removeFromMap(this.bodyInverted, tok, noteId);
    this.notes.delete(noteId);
  }

  getBacklinks(noteId: string): string[] {
    const note = this.notes.get(noteId);
    if (!note) return [];
    const out = new Set<string>();
    for (const key of [normalizeKey(note.title), normalizeKey(note.path)]) {
      const refs = this.backlinks.get(key);
      if (refs) for (const id of refs) if (id !== noteId) out.add(id);
    }
    return [...out];
  }

  filterByTag(tag: string): string[] {
    const set = this.tagIndex.get(tag.toLowerCase());
    return set ? [...set] : [];
  }

  searchNaive(query: string, limit = 20): SearchHit[] {
    const terms = tokenize(query);
    if (terms.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const note of this.notes.values()) {
      const tl = note.title.toLowerCase();
      const bl = note.body.toLowerCase();
      let score = 0;
      let allMatch = true;
      for (const term of terms) {
        const inTitle = tl.includes(term);
        const inBody = bl.includes(term);
        if (!inTitle && !inBody) {
          allMatch = false;
          break;
        }
        score += (inTitle ? 10 : 0) + (inBody ? 1 : 0);
      }
      if (allMatch) hits.push({ noteId: note.noteId, path: note.path, title: note.title, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }

  searchInverted(query: string, limit = 20): SearchHit[] {
    const terms = tokenize(query);
    if (terms.length === 0) return [];
    const scores = new Map<string, number>();

    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      const matches = new Map<string, number>();

      for (const [tok, ids] of this.titleInverted) {
        if (tok === term || tok.startsWith(term)) {
          const w = tok === term ? 12 : 8;
          for (const id of ids) matches.set(id, Math.max(matches.get(id) ?? 0, w));
        }
      }
      for (const [tok, ids] of this.bodyInverted) {
        if (tok === term || tok.startsWith(term)) {
          const w = tok === term ? 2 : 1;
          for (const id of ids) matches.set(id, (matches.get(id) ?? 0) + w);
        }
      }

      if (i === 0) {
        for (const [id, s] of matches) scores.set(id, s);
      } else {
        for (const id of [...scores.keys()]) {
          const s = matches.get(id);
          if (s === undefined) scores.delete(id);
          else scores.set(id, (scores.get(id) ?? 0) + s);
        }
      }
      if (scores.size === 0) return [];
    }

    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([noteId, score]) => {
        const n = this.notes.get(noteId)!;
        return { noteId, path: n.path, title: n.title, score };
      });
  }

  stats() {
    let totalLinks = 0;
    for (const n of this.notes.values()) totalLinks += n.outgoingLinks.length;
    return {
      notes: this.notes.size,
      totalLinks,
      uniqueBacklinkTargets: this.backlinks.size,
      uniqueTags: this.tagIndex.size,
      titleTerms: this.titleInverted.size,
      bodyTerms: this.bodyInverted.size,
    };
  }
}

// Deterministic synthetic generator
const WORDS = [
  "arquitetura", "sincronizacao", "revisao", "vault", "nota", "merge", "conflito",
  "sqlite", "electron", "capacitor", "android", "desktop", "markdown", "wikilink",
  "backlink", "indice", "busca", "offline", "localfirst", "tombstone", "token",
  "dispositivo", "snapshot", "hash", "servidor", "bun", "typescript", "editor",
  "preview", "teclado", "estudo", "projeto", "reuniao", "decisao", "roadmap",
  "teste", "desempenho", "memoria", "latencia", "cache", "plano", "tarefa",
];
const TAGS = ["arch", "sync", "daily", "work", "personal", "reading", "idea", "bug", "spec", "mobile", "desktop", "portfolio"];
const FOLDERS = ["notes", "projects", "journal", "docs/arch", "docs/guides", "archive", "ideas"];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateVault(count: number) {
  const rand = mulberry32(42);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
  const items: Array<{ noteId: string; path: string; raw: string }> = [];

  const titles: string[] = [];
  const meta: Array<{ folder: string; title: string; path: string }> = [];

  for (let i = 0; i < count; i++) {
    const folder = pick(FOLDERS);
    const title = `Note-${i}-${pick(WORDS)}-${pick(WORDS)}`;
    titles.push(title);
    meta.push({ folder, title, path: `${folder}/${title}.md` });
  }

  for (let i = 0; i < count; i++) {
    const { title, path } = meta[i];
    const fmTags = [pick(TAGS), pick(TAGS)];
    const linkCount = 2 + Math.floor(rand() * 5);
    const links: string[] = [];
    for (let l = 0; l < linkCount; l++) {
      const targetIdx = Math.floor(rand() * count);
      links.push(`[[${titles[targetIdx]}|Ref ${targetIdx}]]`);
    }
    const paragraphs: string[] = [];
    const paraCount = 3 + Math.floor(rand() * 5);
    for (let p = 0; p < paraCount; p++) {
      const wCount = 20 + Math.floor(rand() * 25);
      const line: string[] = [];
      for (let w = 0; w < wCount; w++) line.push(pick(WORDS));
      paragraphs.push(line.join(" ") + ".");
    }
    const raw =
      `---\ntags: [${fmTags.join(", ")}]\n---\n\n` +
      `# ${title}\n\n` +
      `${paragraphs.join("\n\n")}\n\n` +
      `Relacionados: ${links.join(", ")} #${pick(TAGS)}\n\n` +
      "```md\n" +
      "Exemplo ignorado: [[NotALink]] #not-a-tag\n" +
      "```\n";

    items.push({ noteId: `n_${i}`, path, raw });
  }
  return items;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function nowMs(): number {
  return Bun.nanoseconds() / 1e6;
}

function runBench(count: number) {
  const vault = generateVault(count);
  const totalBytes = vault.reduce((s, v) => s + Buffer.byteLength(v.raw, "utf8"), 0);

  // Force GC before measuring heap delta
  Bun.gc(true);
  const heapBefore = process.memoryUsage().heapUsed;

  const index = new LocalVaultIndex();
  const t0 = nowMs();
  for (const v of vault) index.upsert(v.noteId, v.path, v.raw);
  const buildMs = nowMs() - t0;

  Bun.gc(true);
  const heapAfter = process.memoryUsage().heapUsed;
  const heapDeltaMb = (heapAfter - heapBefore) / (1024 * 1024);

  // Sanity check: code block wikilink/tag must NOT be indexed
  const fakeBacklinks = index.filterByTag("not-a-tag").length;

  // Incremental updates (200 notes)
  const updateTimes: number[] = [];
  for (let i = 0; i < 200; i++) {
    const v = vault[(i * 7) % vault.length];
    const updated = v.raw + `\nEdit ${i}: novo conteudo #sync [[Note-1]]\n`;
    const u0 = nowMs();
    index.upsert(v.noteId, v.path, updated);
    updateTimes.push(nowMs() - u0);
  }
  updateTimes.sort((a, b) => a - b);

  // Queries
  const queries = ["sincronizacao", "arquitetura conflito", "sync", "note-42", "merge offline"];
  const naiveTimes: number[] = [];
  const invTimes: number[] = [];
  const queryRows: Array<{ q: string; naiveMs: number; invMs: number; naiveHits: number; invHits: number }> = [];

  for (const q of queries) {
    const n0 = nowMs();
    const nHits = index.searchNaive(q);
    const nMs = nowMs() - n0;
    naiveTimes.push(nMs);

    const i0 = nowMs();
    const iHits = index.searchInverted(q);
    const iMs = nowMs() - i0;
    invTimes.push(iMs);

    queryRows.push({ q, naiveMs: nMs, invMs: iMs, naiveHits: nHits.length, invHits: iHits.length });
  }

  // Backlinks & tags
  const b0 = nowMs();
  let blCount = 0;
  for (let i = 0; i < 200; i++) blCount += index.getBacklinks(`n_${i}`).length;
  const backlinkAvgMs = (nowMs() - b0) / 200;

  const tg0 = nowMs();
  let tgCount = 0;
  for (const tag of TAGS) tgCount += index.filterByTag(tag).length;
  const tagAvgMs = (nowMs() - tg0) / TAGS.length;

  console.log(`\n=== Vault: ${count} Notas (${(totalBytes / (1024 * 1024)).toFixed(2)} MB markdown) ===`);
  console.log("Stats:", JSON.stringify(index.stats()));
  console.log(`Code-block guard (#not-a-tag count): ${fakeBacklinks} (expected 0)`);
  console.log(`Full index build : ${buildMs.toFixed(1)} ms (${(buildMs / count).toFixed(3)} ms/nota)`);
  console.log(`Heap delta       : ${heapDeltaMb.toFixed(2)} MB`);
  console.log(
    `Incremental upd  : p50=${percentile(updateTimes, 0.5).toFixed(3)} ms  p95=${percentile(updateTimes, 0.95).toFixed(3)} ms  max=${updateTimes[updateTimes.length - 1].toFixed(3)} ms`,
  );
  console.log(`Backlink lookup  : avg=${backlinkAvgMs.toFixed(4)} ms (total hits across 200: ${blCount})`);
  console.log(`Tag filter       : avg=${tagAvgMs.toFixed(4)} ms (total hits across ${TAGS.length} tags: ${tgCount})`);
  console.log("Search comparison (top 20):");
  for (const r of queryRows) {
    console.log(
      `  "${r.q.padEnd(20)}" | naive=${r.naiveMs.toFixed(2)} ms (${r.naiveHits}) | inverted=${r.invMs.toFixed(2)} ms (${r.invHits})`,
    );
  }
}

console.log("=== Spike 3: Local Vault Index Benchmark (pure TS in-memory, Bun " + Bun.version + ") ===");
runBench(2000);
runBench(5000);
