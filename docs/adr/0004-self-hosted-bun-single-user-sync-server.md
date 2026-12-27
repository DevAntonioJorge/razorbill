# Servidor próprio em Bun, single-user e sem E2E no v1

Para garantir sincronização confiável entre desktop e Android mesmo quando os dispositivos não estão online ao mesmo tempo — e para manter o projeto em TypeScript de ponta a ponta com implantação simples — decidimos construir um servidor próprio em **Bun** (mirando compilação em binário único para self-host), **single-user** com **Tokens de Dispositivo** revogáveis e **sem E2E** no v1 (confiando em HTTPS/TLS e autenticação).

## Opções Consideradas

- **BYO Storage (S3/R2, WebDAV ou Git)**: elimina código de servidor, mas impõe concorrência mais frágil (sem ordenação transacional simples nem push em tempo real) e dificulta coleta de lixo e manutenção de **Tombstones**.
- **Peer-to-peer (LAN / WebRTC)**: dispensa infraestrutura central, mas prejudica o uso diário entre desktop fechado e Android na rua por exigir ambos online e lidar com NAT no mobile.
- **Multi-user com contas**: adiciona cadastro, sessões, isolamento entre usuários e rate limiting antes de o produto servir ao uso pessoal.
- **Criptografia ponta-a-ponta (E2E) desde o v1**: protege o conteúdo mesmo em hospedagem não confiável, mas exige gestão de chave mestra/recuperação e decisão imediata sobre criptografia de caminhos/nomes de arquivo, com risco de perda irreversível dos dados.

## Consequências

- A autenticação por **Token de Dispositivo** permite revogar um **Dispositivo** perdido individualmente e acompanhar o cursor de sincronização por aparelho.
- Como o v1 não suporta anexos nem E2E, o servidor fica enxuto (apenas texto Markdown, **Revisões**, cursor, **Tombstones** e tokens) e fácil de depurar.
- A viabilidade do binário compilado pelo Bun (incluindo banco embutido e arquitetura Linux da hospedagem) deve ser validada cedo durante a implementação.
