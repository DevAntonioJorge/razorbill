// PROTOTYPE / THROWAWAY — Minimal safe Markdown -> HTML preview for Split mode

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInline(raw: string, hasNote: (target: string) => boolean): string {
  const escaped = escapeHtml(raw);
  return escaped
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_all, t: string, alias?: string) => {
      const target = t.trim();
      const label = (alias ?? target).trim();
      const cls = hasNote(target) ? "pv-wikilink" : "pv-wikilink is-missing";
      return `<button type="button" class="${cls}" data-wikilink="${escapeHtml(target)}">${escapeHtml(label)}</button>`;
    })
    .replace(/(^|[\s,(])#([a-zA-Z][\w/-]*)/g, '$1<span class="pv-tag">#$2</span>');
}

export function renderMarkdownPreview(md: string, hasNote: (target: string) => boolean): string {
  const fmMatch = /^---\n[\s\S]*?\n---\n?/.exec(md);
  const lineOffset = fmMatch ? fmMatch[0].split("\n").length - 1 : 0;
  const stripped = fmMatch ? md.slice(fmMatch[0].length) : md;
  const lines = stripped.split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith("```")) {
      closeList();
      if (inCode) {
        out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (line.trim() === "") {
      closeList();
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2], hasNote)}</h${level}>`);
      continue;
    }

    if (line.startsWith("> ")) {
      closeList();
      out.push(`<blockquote>${renderInline(line.slice(2), hasNote)}</blockquote>`);
      continue;
    }

    const task = /^-\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (task) {
      if (!inList) {
        out.push('<ul class="pv-task-list">');
        inList = true;
      }
      const checked = task[1].toLowerCase() === "x";
      out.push(
        `<li class="pv-task"><label><input type="checkbox" data-line="${i + lineOffset}" ${checked ? "checked" : ""} /> <span>${renderInline(task[2], hasNote)}</span></label></li>`,
      );
      continue;
    }

    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${renderInline(bullet[1], hasNote)}</li>`);
      continue;
    }

    const ordered = /^\d+\.\s+(.*)$/.exec(line);
    if (ordered) {
      closeList();
      out.push(`<p class="pv-ol">${renderInline(line, hasNote)}</p>`);
      continue;
    }

    closeList();
    out.push(`<p>${renderInline(line, hasNote)}</p>`);
  }

  closeList();
  if (inCode) {
    out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  return out.join("\n");
}
