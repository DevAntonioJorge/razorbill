# PRD: razorbill v1

## Problema

O usuário precisa de um editor de notas Markdown no estilo Obsidian que funcione de forma confiável tanto no desktop quanto no Android, sem depender de serviços proprietários de sincronização e mantendo portabilidade real dos arquivos no desktop. Ao mesmo tempo, o projeto cumpre papel de portfólio técnico, exigindo decisões arquiteturais genuínas — em especial um motor de sincronização próprio — em vez de apenas empacotar serviços de terceiros.

## Público-Alvo e Objetivos

- **Uso pessoal (primário)**: uso diário no desktop e no Android para captura, organização e consulta de notas Markdown com sincronização confiável mesmo após períodos offline.
- **Portfólio técnico**: demonstrar arquitetura local-first em TypeScript de ponta a ponta, separação limpa entre domínio e plataformas, protocolo de sincronização próprio com resolução determinística de conflitos e implantação self-hosted enxuta.

### Critérios de Sucesso

- Criar, editar, renomear, mover e excluir **Notas** no desktop e no Android com sincronização incremental consistente entre os dois **Dispositivos**.
- Abrir e editar **Notas** do **Vault** no desktop com ferramentas externas (ex.: editor de texto, Git, terminal) sem corromper dados ou perder alterações após sincronizar.
- Nenhuma perda silenciosa de dados em cenários de edição offline concorrente (alterações conflitantes geram merge limpo ou **Cópia de Conflito**).
- Navegar entre **Notas** usando **Wikilinks**, consultar **Backlinks**, filtrar por **Tags** e encontrar conteúdo rapidamente via busca local.
- Subir o servidor de sincronização self-hosted de forma simples, como instância single-user autenticada por **Tokens de Dispositivo**.

## Escopo (In Scope — v1)

- **Gerenciamento de Vault e Notas**: hierarquia de pastas, criação, leitura, edição, renomeação, movimentação e exclusão (com **Tombstones**) de **Notas** `.md`.
- **Editor Markdown**: edição e leitura confortáveis de Markdown em desktop e Android.
- **Organização e navegação estilo Obsidian**:
  - **Wikilinks** (`[[Nota]]`) com navegação direta e tratamento em renomeações dentro do app.
  - **Backlinks** derivados automaticamente das referências existentes no **Vault**.
  - **Tags** para classificação e filtro transversal às pastas.
  - Busca rápida por título e conteúdo.
- **Sincronização própria entre desktop e Android**:
  - Servidor próprio self-hosted para um único usuário (**single-user**) com autenticação por **Token de Dispositivo** revogável.
  - Funcionamento offline-first com sincronização incremental por **Revisão** e detecção de conflitos baseada em hash e **Base Snapshot**.
  - Entrega inicial de resolução de conflitos com LWW + **Cópia de Conflito**, evoluindo para 3-way merge no cliente sobre o mesmo protocolo de **Revisão**.
- **Portabilidade por plataforma**:
  - No desktop: **Notas** armazenadas como arquivos `.md` reais em pasta escolhida pelo usuário, editáveis externamente.
  - No Android: **Notas** armazenadas como arquivos `.md` reais na pasta privada do aplicativo (sem acesso externo direto).

## Fora do Escopo (Non-Goals — v1)

- Anexos e arquivos binários (imagens, PDFs e endpoint dedicado de blobs).
- Graph view, canvas visual e sistema de plugins ou temas customizados.
- Criptografia ponta-a-ponta (E2E / servidor zero-knowledge).
- Suporte multi-user, cadastro público de contas ou colaboração em tempo real multi-cursor.
- Acesso a pastas externas do usuário no Android (via Scoped Storage / SAF).
- Cliente web independente (fora do escopo do v1).

## Decisões-Chave

- Arquivos `.md` reais são a fonte da verdade ([ADR-0001](../adr/0001-markdown-files-as-source-of-truth.md)).
- Clientes **Electron** (desktop) e **Capacitor** (Android) sobre um núcleo compartilhado em TypeScript ([ADR-0002](../adr/0002-electron-and-capacitor-shells.md)).
- Protocolo próprio baseado em **Revisão**, hash e **Base Snapshot**, com 3-way merge no cliente ([ADR-0003](../adr/0003-revision-hash-sync-with-client-3way-merge.md)).
- Servidor próprio em TypeScript/Bun compilado como binário único, single-user com **Tokens de Dispositivo** e sem E2E no v1 ([ADR-0004](../adr/0004-self-hosted-bun-single-user-sync-server.md)).

## Premissas e Riscos

- **Premissa**: apenas o desktop sofre edições externas feitas fora do aplicativo; no Android, somente o próprio app altera as **Notas**.
- **Risco — renomeação externa no desktop**: quando um arquivo `.md` é renomeado ou movido fora do aplicativo (VS Code, Git, terminal), o identificador interno pode não ser preservado automaticamente, podendo aparecer como exclusão + criação.
- **Risco — divergência de comportamento entre plataformas**: WebView do Android e desktop têm diferenças de teclado, IME, lifecycle e desempenho em editores Markdown; validar cedo no aparelho real.
- **Risco — empacotamento do servidor**: a compilação em binário único do Bun precisa ser validada cedo na plataforma-alvo de hospedagem (ex.: Linux x64/ARM) e com o acesso a banco local.
- **Risco — evolução de segurança**: sem E2E no v1, a confidencialidade dos dados em trânsito e repouso depende de HTTPS/TLS e da segurança do ambiente self-hosted.

## Perguntas em Aberto (para `to-spec` / protótipo)

- Qual modo de edição Markdown será o padrão no v1 (*Live Preview* inline vs *Source + Preview*)?
- Qual stack de interface web compartilhada e índice local será adotada nos clientes?
- Como o desktop deve classificar renomeações externas (heurística por hash em janela curta vs tratar sempre como exclusão + criação no v1)?
- Qual será o fluxo exato de emissão, listagem e revogação de **Tokens de Dispositivo** no servidor?
- Vale prever um campo de envelope versionado de codificação de payload desde o v1 para facilitar uma eventual adição de E2E no futuro?
