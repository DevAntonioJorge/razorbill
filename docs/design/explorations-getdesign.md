# Explorações de Direção Visual — `getdesign.md` (Issue #2)

> **Página de comparação no Doop:** `https://doop.design/c/Mqsz66ZmmA?page=SwVaJJjcP6` (`Explorations (getdesign.md)`)
> **Origem dos specs:** catálogo público [`getdesign.md`](https://getdesign.md/) / [`VoltAgent/awesome-design-md`](https://github.com/VoltAgent/awesome-design-md)
> **Objetivo:** testar 4 sistemas reais na mesma tela Desktop Live Preview (`arquitetura/protocolo-sync.md`, `1280×800`) **sem** alterar o baseline atual ([razorbill-v1-design-system.md](./razorbill-v1-design-system.md)) até aprovação.

---

## 1. Candidatos Testados

| Rank | Direção | Origem | Frame Doop | Preview | Registro |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1º** | **E3 · Cursor** | `design-md/cursor` | `nuMvZN5juj` | `https://doop.design/i/nuMvZN5juj.png?scale=2` | Pedra quente (`#f7f7f4`), laranja sinal (`#f54e00`), `Plus Jakarta Sans`, tags pastéis semânticas |
| **2º** | **E1 · Claude** | `design-md/claude` | `l-Z20vfBzn` | `https://doop.design/i/l-Z20vfBzn.png?scale=2` | Creme literário (`#faf9f5`), terracota (`#cc785c`), `Lora`, chrome mais silencioso |
| **3º** | **E2 · Linear** | `design-md/linear.app` | `AVvdMBuJu_` | `https://doop.design/i/AVvdMBuJu_.png?scale=2` | Dark obsidian (`#010102`), indigo cirúrgico (`#5e6ad2`), `Geist` + `Geist Mono` |
| **4º** | **E4 · GitBook** | `design-md/gitbook` | `DZZEPE54O0` | `https://doop.design/i/DZZEPE54O0.png?scale=2` | Branco puro (`#ffffff`), pílulas `#1c1917`, ember raro (`#fe551b`), `DM Sans` |

*Todos os 4 frames passaram em `inspect_frame` com `problemCount: 0`.*

---

## 2. Comparativo Direto para o `razorbill v1`

| Critério | Baseline (`Archival Paper & Cobalt`) | E3 · Cursor | E1 · Claude | E2 · Linear | E4 · GitBook |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Conforto em sessões longas** | Alto (`#f8f7f4` / `#141518`) | Alto (`#f7f7f4`) | Muito alto (`#faf9f5`) | Médio (`#010102` gera halation/OLED smear) | Baixo (`#ffffff` puro cansa) |
| **Calma do chrome** | Alta | Boa (tags coloridas distraem pouco) | **Melhor** | Muito boa (dark) | Fraca (4 pílulas pretas `#1c1917`) |
| **Wikilink vs inexistente** | **Muito clara** (cobalto vs vermelho) | Boa (laranja vs carmesim) | **Fraca** (terracota vs tijolo parecidos) | **Melhor contraste de matiz** (indigo vs coral) | Moderada (tracejado nítido) |
| **Prosa + código + checklist** | Boa (`Source Serif 4` serifado) | **Melhor** (`Plus Jakarta Sans`) | Boa, mas serif briga com código inline | Muito boa (`Geist`) | Muito boa (`DM Sans`) |
| **Semântica de status (Sync/Conflito)** | Forte (verde/âmbar/vermelho) | Forte (verde esmeralda) | Boa (verde + âmbar) | Boa (ponto verde; metadata dim) | Fraca (dot preto; conflito pêssego) |

---

## 3. Síntese & Oportunidades de Evolução

O baseline atual (**Archival Paper & Cobalt Ink**) já combina o que cada referência faz melhor — fundo quente sem ofuscamento, dark mode sem OLED smear (`#141518`) e separação imediata entre `[[Wikilink existente]]` (cobalto) e `[[inexistente]]` (vermelho tracejado).

**Ideias concretas do teste que valem considerar:**
1. **De `E3 · Cursor`:** avaliar **`Plus Jakarta Sans` / `Geist`** como padrão para o corpo da Nota em Vaults técnicos (deixando `Source Serif 4` como opção editorial/leitura), além de suavizar o laranja/vermelho em favor de um único acento.
2. **De `E1 · Claude`:** manter o chrome ultra-discreto e bordas quentes sutis, evitando botões/pílulas sólidas escuras espalhadas pelo shell.
3. **De `E2 · Linear`:** no tema escuro, preservar hairlines finas e elevar contraste de metadados (`r38`, `§ Fase 2`) e links indigo/cobalto.
4. **Evitar de `E4 · GitBook`:** pílulas `#1c1917` pesadas e neutralizar a cor do indicador de sincronização.
