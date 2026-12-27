# Electron e Capacitor sobre core TypeScript

Para manter o projeto quase integralmente em TypeScript e reduzir atrito com sistema de arquivos no desktop e APIs móveis no Android, decidimos usar **Electron** (desktop) e **Capacitor** (Android) como cascas finas sobre um núcleo TypeScript compartilhado e uma interface `FileSystemAdapter`, em vez de **Tauri v2**.

## Opções Consideradas

- **Tauri v2 (desktop + Android)**: entrega binários menores e menor consumo de RAM com uma única base nativa, mas exige Rust (e Kotlin no mobile) para operações de sistema de arquivos, file watching, permissões e plugins móveis menos maduros, desviando esforço do foco em TypeScript e no motor de sincronização.

## Consequências

- No desktop, acesso a Node.js (`fs`, file watching confiável e índice local) elimina código Rust e permissões complexas para pastas arbitrárias.
- No Android, o ecossistema maduro do Capacitor cobre bem armazenamento privado, lifecycle e debug quando combinado à decisão de manter as **Notas** no sandbox do app ([ADR-0001](0001-markdown-files-as-source-of-truth.md)).
- O preço aceito é manter duas cascas finas de plataforma e um pacote desktop maior (~100-150 MB) e com maior consumo de memória em comparação ao Tauri.
- A abstração `FileSystemAdapter` permite testar o core e o motor de sincronização integralmente em memória ou Node, sem depender das cascas nativas.
