// PROTOTYPE / THROWAWAY — Sample Vault data for Spike 4

export interface SampleNote {
  id: string;
  path: string;
  title: string;
  content: string;
}

export const INITIAL_NOTES: SampleNote[] = [
  {
    id: "n_home",
    path: "Home.md",
    title: "Home",
    content: `---
tags: [arch, v1]
---

# razorbill v1 — Spike do Editor

Este protótipo compara **Live Preview** inline, *Source + Preview* e Source puro usando CodeMirror 6.

> Dica: mova o cursor para uma linha com \`**negrito**\`, \`# heading\` ou \`[[Wikilink]]\` para ver os marcadores reaparecerem.

## Checklist de teste

- [x] Digitar acentuação e composição IME (ç, ã, é, ô)
- [ ] Clicar em [[Sync Protocol|Protocolo de Sync]] e [[Editor Spike]]
- [ ] Alternar entre modos mantendo o cursor e o texto
- [ ] Testar ~~texto riscado~~ e \`código inline\`

## Referências

- Veja o plano em [[Sync Protocol]] e as notas em [[Daily Log]].
- Tags de exemplo: #editor #mobile #prototype

\`\`\`ts
// Blocos de código não devem virar [[Wikilink]] nem #tag
const sample = "[[ignorado]] #ignorado";
\`\`\`
`,
  },
  {
    id: "n_sync",
    path: "docs/Sync Protocol.md",
    title: "Sync Protocol",
    content: `# Sync Protocol

Baseado em **Revisão**, hash SHA-256 e **Base Snapshot** com merge de três vias no cliente.

## Pontos validados nos Spikes 1–3

- [x] \`bun build --compile\` + \`bun:sqlite\` em WAL (231 ms build, ~1 ms startup)
- [x] Heurística de rename \`guarded-hash\` com **zero falsos positivos**
- [x] Índice local em memória (<0.1 ms por atualização incremental)

Voltar para [[Home]] ou revisar [[Editor Spike]].

#sync #arch
`,
  },
  {
    id: "n_editor",
    path: "Editor Spike.md",
    title: "Editor Spike",
    content: `# Editor Spike

Pergunta: qual modo deve ser o padrão do **razorbill v1**?

## Critérios de comparação

1. **Live Preview**: mais próximo do Obsidian, mas exige atenção a seleção, atalhos e **IME no Android WebView**.
2. **Source + Preview**: zero surpresa na edição e simples de manter; no celular vira abas/toggle.
3. **Source Only**: baseline puro de performance e fidelidade de cursor.

Links relacionados: [[Home]] e [[Daily Log|Diário]].

#editor #ux #mobile
`,
  },
  {
    id: "n_daily",
    path: "journal/Daily Log.md",
    title: "Daily Log",
    content: `# Daily Log

Notas rápidas do dia sobre [[Home]] e [[Sync Protocol]].

- [x] Testar composição IME no navegador
- [ ] Validar em WebView Android real quando possível

#daily #editor
`,
  },
];
