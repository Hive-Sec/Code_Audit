# D-26 — Container único com Docker e scan local por padrão

KAN-112 · 2026-12-08 · Status: **aprovada pela equipe**

Substitui a [D-07 — Onde as duas VPS rodam](D-07-hospedagem.md). Esta ADR só registra a decisão; não altera código, CI nem `infra/`.

## Contexto

A D-07 previa duas VPS na Hetzner: a VPS A com API, banco, chave mestra de evidências e credenciais; a VPS B, descartável, rodando cada job num sandbox Podman sem rede. O HIVE Code Audit passou a ser distribuído como **open source self-hosted** (D-25, KAN-103): quem roda a instância audita o próprio código. Para esse uso, exigir duas VPS, Terraform e regras de firewall é custo de instalação alto, e clonar do GitHub obriga a configurar um GitHub App antes do primeiro scan.

## Decisão (equipe, 2026-12-08)

1. **Implantação em Docker, container único.** A API (NestJS), o worker (scanners + agente Pi) e o console (build estático) rodam no **mesmo container**. O Postgres roda em container separado, no mesmo `compose.yaml`. Substitui as duas VPS da D-07.
2. **Scan local por padrão.** O código vem de um diretório do host montado só leitura (`./projects:/projects:ro`, configurável por `HIVE_PROJECTS_DIR`). Cada subdiretório é um projeto. O console lista os projetos dali.
3. **GitHub opcional, desligado por padrão** (`HIVE_GITHUB_ENABLED=false`). Ligado, serve para o Fix abrir PR. Desligado, o Fix entrega um patch (diff) para baixar.
4. **Infra de VPS** (Terraform Hetzner, nftables, cloud-init) vai para `examples/vps-hetzner/` como referência sem manutenção (KAN-110).

## Consequências

### O que se perde em isolamento

- **Antes:** cada job rodava num sandbox Podman sem rede na VPS B, separado da VPS A, que guarda o banco, a chave mestra de evidências e as credenciais. Um repositório malicioso que explorasse um scanner ou o agente ficava preso no sandbox.
- **Agora:** scanners e agente rodam no mesmo container e com o mesmo usuário da API. Se um deles for explorado por conteúdo do repositório auditado, o processo comprometido consegue ler o ambiente da API (por exemplo `/proc/<pid>/environ`): `DATABASE_URL`, `EVIDENCE_MASTER_KEY`, chave do provedor de IA e credenciais do GitHub, se ligado. Com isso consegue ler e alterar o banco, decifrar evidências e usar as credenciais fora do HIVE.
- O container também precisa de saída de rede para o provedor de IA. O "sem rede" do scan **deixa de valer no nível de rede**; continua valendo só por flag dos scanners (`--offline`, bases locais). Um processo comprometido tem saída de rede para exfiltrar o que leu.
- A chave do provedor de IA, que pela D-20 existia só no proxy de inferência, passa a estar no mesmo container que processa o código auditado.
- Não há mais VPS descartável para reconstruir por suspeita de comprometimento (D-07, política de descarte); a resposta passa a ser recriar o container e **rotacionar todos os segredos** da instância.

**Isso é aceitável** para o modelo self-hosted em que quem roda a instância audita o próprio código, que já é confiável para ela.

**Isso não é aceitável** para auditar código de terceiros não confiável (repositórios de clientes, contribuições externas, dependências suspeitas). Para esse uso, esta implantação não oferece o isolamento necessário; é preciso o caminho de evolução abaixo ou a arquitetura da D-07.

### Mitigações que continuam ou passam a valer

- Diretório de projetos montado **só leitura**; o job trabalha numa cópia efêmera, apagada no fim.
- Scanners com argumentos fixos e ambiente mínimo (`systemEnv`), bases offline, sem buscar nada na rede.
- Agente Pi sem shell, sem rede e só com ferramentas de leitura (D-20), com `tool_call` hook.
- Container sem root, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, **sem `docker.sock`**.
- Segredos preferencialmente por arquivo (`*__FILE`) em vez de variável de ambiente, quando suportado.

Essas mitigações reduzem a superfície de ataque, mas não substituem o isolamento de processo e de rede que existia: nenhuma delas impede um processo explorado de ler o ambiente da API.

### Caminho de evolução (opção futura, não decisão)

Separar o worker num segundo container, sem acesso ao banco e sem os segredos da API, falando com a API pela API do runtime (gRPC/mTLS, já definida em `proto/runtime/v1/runtime.proto`). Isso recupera boa parte do isolamento sem voltar para VPS.

### Código afetado (só listado; nada muda neste ticket)

- `src/runner/sandbox.ts` (Podman por job) deixa de ser o caminho padrão.
- `src/runner/fetch.ts` (clone do GitHub) vira caminho opcional.
- Fonte local de projetos: KAN-111.
- Imagem Docker: KAN-113.
- Mudança do console (projetos em vez de repositórios, GitHub opcional, patch do Fix): `docs/console-spec.md`.

## Fontes

- [D-07 — Onde as duas VPS rodam: provedor, região e descarte](D-07-hospedagem.md) (substituída).
- [D-20 — Pi: versão, provider via proxy, ferramentas restritas](D-20-pi-ferramentas-e-isolamento.md).
- [D-25 — Licença open source do HIVE Code Audit](D-25-licenca-open-source.md).
- `docs/console-spec.md`.
