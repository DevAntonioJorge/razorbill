# Domain & Initial Docs

How workflow skills consume this repo's domain documentation and initial artifacts.

## Read before exploring

- **`GLOSSARY.md`** at the repo root — or **`GLOSSARY-MAP.md`** if it exists, which points to one `GLOSSARY.md` per bounded context. Read each glossary relevant to the area.
- **`docs/adr/`** — read ADRs touching the area (in multi-context repos, also check `src/<context>/docs/adr/`).
- **`docs/prd/`** — read the originating PRD if referenced or matching the feature.

If any of these files don't exist, **proceed silently**. Do not flag their absence or create them upfront. `brainstorm`'s optional **Crystallization Gate** creates them lazily when terms, PRDs, or ADRs actually crystallize.

## File structure

Single-context repo (default):

```text
/
├── GLOSSARY.md
├── docs/
│   ├── prd/
│   │   └── <feature-slug>.md
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

Multi-context repo (presence of `GLOSSARY-MAP.md` at the root):

```text
/
├── GLOSSARY-MAP.md
├── docs/
│   ├── prd/
│   └── adr/                           # system-wide decisions
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  # context-specific decisions
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## Vocabulary rules

- When naming domain concepts (specs, tickets, test names, PR descriptions), use canonical terms from `GLOSSARY.md`. Do not drift to terms listed under `_Avoid_`.
- If a needed concept is missing or conflicts with existing usage, flag it for the user (or refine during `brainstorm`).

## Flag ADR conflicts

If a proposal contradicts an existing ADR, call it out explicitly instead of silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), worth reopening because..._
