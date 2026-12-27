# Glossary

Vocabulário canônico de domínio do **razorbill**. Use estes termos em PRDs, specs, ADRs, tickets, testes e código de domínio.

## Vault

Coleção única de **Notas** organizadas em uma hierarquia de pastas pertencente ao usuário. É a unidade sincronizada entre todos os **Dispositivos**.

_Evitar:_ workspace, repositório, caderno, espaço, notebook.

## Nota

Documento em texto plano Markdown (`.md`) dentro de um **Vault**, identificado de forma estável independentemente de renomeações ou movimentações feitas dentro do aplicativo. É a fonte da verdade do conteúdo do usuário.

_Evitar:_ página, arquivo (quando se referir ao conceito de domínio), documento, card, entry.

## Revisão

Versão imutável e sequencial de uma **Nota** registrada no servidor de sincronização após uma alteração aceita. Serve como base para detecção de conflitos e sincronização incremental entre **Dispositivos**.

_Evitar:_ commit, versão (quando se referir ao registro sequencial do servidor), snapshot.

## Base Snapshot

Último conteúdo confirmado de uma **Nota** que um **Dispositivo** sincronizou com o servidor em determinada **Revisão**. É a referência comum usada para calcular alterações locais e remotas em um merge de três vias.

_Evitar:_ ancestral, checkpoint, estado anterior, diff base.

## Cópia de Conflito

Nova **Nota** gerada automaticamente quando alterações concorrentes em dois **Dispositivos** não podem ser mescladas de forma segura sem risco de perda de dados. Preserva integralmente a versão divergente para revisão manual do usuário.

_Evitar:_ duplicata, branch, fork, arquivo de erro.

## Tombstone

Registro persistente que marca a exclusão lógica de uma **Nota** para que **Dispositivos** offline reconheçam a remoção ao sincronizar novamente, evitando que a nota seja recriada por engano.

_Evitar:_ soft delete flag (no vocabulário de produto), lixeira, registro morto.

## Dispositivo

Instalação cliente do aplicativo (desktop ou Android) autorizada a sincronizar um **Vault** com o servidor próprio. Mantém sua própria cópia local das **Notas** e um cursor independente de sincronização.

_Evitar:_ nó, peer, sessão, cliente (quando se referir à instalação registrada).

## Token de Dispositivo

Credencial exclusiva e revogável associada a um único **Dispositivo** para autenticá-lo no servidor de sincronização sem expor ou compartilhar a credencial de outros dispositivos.

_Evitar:_ API key global, senha, cookie de sessão.

## Wikilink

Referência interna entre **Notas** escrita diretamente no texto Markdown (no formato `[[Destino]]`). Conecta o **Vault** de forma navegável e deve ser mantida coerente quando a nota de destino é renomeada pelo app.

_Evitar:_ hyperlink (para links internos), tag, menção, âncora.

## Backlink

Referência inversa derivada automaticamente pelo índice local indicando quais **Notas** contêm um **Wikilink** apontando para a **Nota** atual.

_Evitar:_ link de entrada, referência reversa, citação.

## Tag

Rótulo livre associado a uma **Nota** (no corpo do Markdown ou em metadados frontmatter) usado para agrupamento e busca transversal fora da hierarquia de pastas.

_Evitar:_ categoria, pasta virtual, label, hashtag (como termo de domínio).
