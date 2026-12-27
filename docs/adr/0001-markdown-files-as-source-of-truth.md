# Arquivos .md reais como fonte da verdade

Como o **razorbill** precisa servir ao uso pessoal no estilo Obsidian e manter portabilidade real com ferramentas externas (editor de texto, Git, terminal), decidimos armazenar cada **Nota** como um arquivo `.md` real em disco em vez de usar um banco local-first como fonte primária. No desktop o **Vault** fica em uma pasta escolhida pelo usuário; no Android fica na pasta privada (sandbox) do aplicativo, eliminando a necessidade de acesso a pastas externas (SAF / Scoped Storage).

## Opções Consideradas

- **Banco local-first (SQLite/IndexedDB) com import/export `.md`**: simplificaria o motor de sincronização (IDs imutáveis e ausência de edições externas), mas quebraria a experiência de abrir a pasta do **Vault** diretamente no VS Code, terminal ou Git no desktop.
- **Arquivos `.md` em pasta compartilhada também no Android (via SAF)**: permitiria acesso externo no celular, porém introduz atrito severo de permissões, ausência de file watcher nativo confiável e maior necessidade de código Kotlin para um benefício que o usuário não necessita.

## Consequências

- Apenas o desktop precisa lidar com detecção de edições externas e conflitos originados fora do app; no Android, todas as mutações passam pelo próprio aplicativo.
- Um índice local auxiliar ainda é necessário para busca rápida, **Wikilinks**, **Backlinks**, **Tags** e metadados de sincronização (`noteId`, **Revisão**, hash e **Base Snapshot**).
- Renomeações e movimentações feitas *fora* do aplicativo no desktop podem não preservar a identidade da **Nota** automaticamente sem heurística adicional.
