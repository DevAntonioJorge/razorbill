# Sync por revisão, hash e 3-way merge no cliente

Como as **Notas** são arquivos `.md` editados também fora do aplicativo no desktop ([ADR-0001](0001-markdown-files-as-source-of-truth.md)), decidimos construir um protocolo próprio baseado em **Revisão**, hash de conteúdo e **Base Snapshot**, com concorrência otimista (`baseRev`) no servidor e resolução de conflitos no cliente. O MVP pode operar com LWW + **Cópia de Conflito** e evoluir para **3-way merge** por linha no cliente sem alterar o protocolo do servidor.

## Opções Consideradas

- **CRDT (ex.: Yjs, Automerge, Loro)**: ideal para colaboração simultânea em tempo real, mas exige manter estado binário paralelo para cada `.md`, sintetizar operações via diff a cada edição externa e delega a parte central do motor de sincronização a uma biblioteca pronta.
- **LWW puro (sem merge e sem histórico de base)**: simples de implementar, mas gera duplicatas frequentes sempre que o usuário edita regiões diferentes da mesma **Nota** em dois **Dispositivos** offline.

## Consequências

- O servidor nunca precisa interpretar o conteúdo Markdown para ordenar **Revisões** ou detectar conflitos — valida apenas concorrência otimista (`baseRev` vs revisão atual) e gerencia cursor incremental e **Tombstones**.
- O cliente precisa persistir o **Base Snapshot** (último conteúdo sincronizado) e o último hash/revisão de cada **Nota** para distinguir mudanças locais, remotas e concorrentes.
- O motor de sincronização permanece autoral, previsível, testável e sem acoplamento a formatos binários opacos ao lado dos arquivos `.md`.
