# PRD — HIVE Code Audit

> Documento em português que consolida o produto, a implementação encontrada no repositório e o escopo funcional planejado. **Não substitui** a especificação normativa em `docs/requisitos/` nem declara que funcionalidades planejadas já estão prontas.

## 1. Resumo do produto

A **HIVE Code Audit** é uma plataforma de auditoria de segurança de código-fonte para repositórios GitHub. Combina scanners determinísticos, revisão contextual por agente de IA e, no modo de correção, uma proposta de patch entregue em uma pull request (PR) para aprovação humana. O produto busca reduzir o esforço para localizar, entender e corrigir problemas sem entregar ao agente autoridade irrestrita sobre o repositório.

As regras Semgrep próprias da HIVE e as referências a OWASP/ASVS são **heurísticas de triagem**. Não certificam conformidade, não garantem cobertura integral e não provam, isoladamente, que uma vulnerabilidade é explorável.

### Estado executivo

O repositório contém uma base técnica substancial — API, esquema PostgreSQL, RLS, contratos gRPC/mTLS, scanners, helpers de fetch/sandbox/Pi e protótipo de console — mas **ainda não representa uma aplicação operável em produção**. Falta conectar essas peças no fluxo real de job, implantar os serviços e provar o isolamento em Linux/Podman. As telas de cliente usam dados demonstrativos; o worker não orquestra ainda o fluxo completo.

## 2. Problema e proposta de valor

Equipes de engenharia e segurança precisam revisar código, priorizar achados reais e produzir correções seguras. Scanners sozinhos geram alertas que exigem contexto; correções manuais consomem tempo e podem não fechar a causa raiz.

A HIVE propõe:

1. selecionar um commit e escopo autorizados;
2. executar scanners de forma controlada;
3. usar IA para revisar pontos de risco com evidência de código e metodologia rastreável;
4. apresentar findings, cobertura, confiança, custo e relatório;
5. em etapa posterior, gerar uma correção mínima e abrir PR apenas após aprovação explícita.

## 3. Objetivos e limites

### Objetivos

- Encontrar e explicar problemas de segurança com localização, evidência mascarada, impacto, severidade, confiança e correção sugerida.
- Manter rastreabilidade de commit, versões dos scanners/modelo/prompt/skills e cobertura da revisão.
- Isolar a análise do código do cliente, limitar rede, ferramentas, recursos, duração e custo.
- Permitir operação por consultoria na fase inicial e evoluir para autosserviço do cliente.
- Submeter qualquer alteração ao repositório a uma aprovação humana explícita; nunca fazer merge automático.

### Fora do escopo do lançamento inicial

- Pentest ativo, exploração de sistemas em execução ou execução de scripts/testes fornecidos pelo repositório.
- Prometer ausência de vulnerabilidades, certificação ASVS ou conformidade automática.
- Permitir que o agente escolha skills, comandos, URLs, ferramentas, permissões ou escopo livremente.
- Escrita direta na branch principal, force-push ou merge automático.
- Suporte irrestrito a toda linguagem/framework antes de existir cobertura e medição confiáveis.

## 4. Usuários e responsabilidades

| Persona | Necessidade | Ações previstas |
|---|---|---|
| Operador/consultor HIVE | Operar clientes, jobs, créditos, suporte e kill switch | Conectar repositório, confirmar escopo/execução, acompanhar eventos, revisar relatório e auditar ações |
| Engenheiro/analista do cliente | Entender e priorizar risco no próprio código | Consultar jobs/findings/relatórios, filtrar resultados e aprovar/rejeitar uma PR |
| Responsável de segurança/tenant owner | Controlar acesso e custo da organização | Gerenciar repositórios/membros, saldo, limites e solicitações de exclusão |
| Worker/runtime | Executar etapas autorizadas de maneira determinística | Reivindicar job, buscar commit, executar scans/análise, enviar eventos/resultados e confirmar descarte |

**Situação do modelo de usuários:** a tabela `users` guarda identidade GitHub global, mas o esquema atual não contém tabela de vínculo usuário–tenant nem papéis por tenant. A autorização multiusuário pretendida não deve ser considerada completa apenas porque existe RLS.

## 5. Fases do produto

As fases abaixo refletem o faseamento da especificação e o Jira; não são uma declaração de entrega concluída.

| Fase | Resultado do produto | Situação observada |
|---|---|---|
| F1 — serviço operado pela HIVE | Operador configura escopo, executa Review, acompanha job e entrega relatório; execução somente leitura | Componentes e testes existem, mas o caminho real API → worker → scanner → IA não está integrado; telas são protótipos |
| F2 — correção via PR | IA propõe patch em cópia isolada; scanner verifica; usuário aprova Gate 3; publisher abre PR em branch de segurança | Helper e skill de correção existem; seleção pelo worker, verificação integrada e publisher ainda faltam |
| F3 — autosserviço | Login do cliente, conexão/desconexão de repositório, Review, histórico, saldo, pagamentos e notas fiscais | Histórias Jira seguem abertas; dados das telas atuais são demonstrativos |
| F4 — escala/compliance | Mais stacks, fluxos adicionais, histórico ampliado e relatórios de compliance | Planejado; não deve ser anunciado como capacidade atual |

## 6. Fluxos principais

### 6.1 Conectar repositório

1. Usuário/operador autentica e seleciona uma GitHub App instalada apenas nos repositórios autorizados.
2. Sistema valida instalação e permissões mínimas de leitura.
3. Associação tenant–repositório é gravada; revogação deve invalidar a autorização e impedir novos fetches.

**Estado atual:** há código para assinar JWT, solicitar token de instalação de leitura e validar assinatura de webhook. O controller de webhook atualmente apenas aceita a requisição após validar a assinatura; o ciclo de instalação, associação e revogação ainda precisa ser integrado ao produto.

### 6.2 Review (auditoria somente leitura)

1. **Gate 1 — escopo:** usuário escolhe repositório, commit/branch e caminhos por controles estruturados; não há prompt livre.
2. **Gate 2 — execução:** usuário confirma a execução e o custo/reserva estimados.
3. **FETCH:** clona o commit imutável do GitHub com token de leitura restrito e temporário.
4. **SCAN:** executa scanners com perfis fixos e sem rede, normaliza/deduplica e mascara evidências.
5. **ANALYZE:** Pi upstream fixado, extensão HIVE e skills escolhidas pelo worker revisam caminhos de risco. O agente lê somente o necessário, sem shell nem rede direta; a saída ao provedor deve passar exclusivamente pelo proxy.
6. **RESULTADO:** findings, cobertura, consumo, eventos e relatório SARIF/JSON são apresentados ao operador/cliente autorizado.
7. **CLEANUP:** clone e diretórios temporários são removidos; a conclusão só deve ser declarada após confirmação do descarte.

**Estado atual:** no container único (D-26) o worker em processo encadeia FETCH (cópia do projeto local), SCAN, ANALYZE (quando há chave de IA), CLEANUP e resultado. Jobs de revisão (`mode: scan`) são criados e confirmados pela API (`POST /api/v1/projects/:name/jobs`, `confirm-scope`, `confirm-run`, KAN-95); o FETCH a partir do GitHub e o modo Fix ainda não estão ligados. Na instância self-hosted os créditos ficam desligados por padrão (`HIVE_CREDITS_ENABLED=false`, KAN-103): o gate 2 não reserva crédito e o limite é o teto de tokens/turnos por job.

### 6.3 Finding e relatório

Cada finding deve conter classe/origem, regra, localização, evidência curta e mascarada, impacto, sugestão de correção, severidade, confiança, CWE e skill/version quando aplicável. A cobertura registra o que foi analisado e o que ficou de fora. O relatório atual é orientado a SARIF/JSON; a geração de PDF/compliance é fase posterior.

### 6.4 Fix (correção assistida)

1. Só é elegível finding de alta confiança, com evidência de ferramenta e revisão concluída no mesmo commit.
2. Worker cria cópia gravável isolada e carrega `hive-fix` junto da skill específica de classe/linguagem.
3. Agente corrige causa raiz apenas nos arquivos explicitamente autorizados; não executa scripts/testes do cliente.
4. Worker calcula o diff e reexecuta scanner/regra. Finding persistente, novo finding, diff fora do escopo ou verificação falha bloqueiam publicação.
5. **Gate 3:** usuário aprova ou rejeita. Só então publisher separado usa credencial de escrita mínima para abrir PR em branch de segurança. Nunca há merge automático.

**Estado atual:** `hive-fix` é uma instrução documental; ainda não é carregada pelo worker. O fluxo backend de Fix/publisher/reverificação não está integrado.

### 6.5 Créditos, pagamentos e histórico

- O modelo interno prevê reserva, débito, liberação/refund e medição por job/etapa.
- O esquema possui ledger de créditos append-only e métricas de uso/LLMOps.
- Compra/recarga, webhooks idempotentes de pagamento e notas fiscais continuam no backlog; não há gateway conectado demonstrado no código atual.

## 7. Funcionalidades e estado da implementação

| Área | O que existe no repositório | O que ainda não deve ser apresentado como pronto |
|---|---|---|
| API e banco | NestJS/Bun, configuração validada, health controller, API runtime gRPC/mTLS, migrações SQL, Kysely/pg, fila e estados no banco | API completa de criação de jobs, autenticação/autorização de clientes e integração operacional do worker |
| GitHub | Assinatura de webhook, JWT/token de instalação read-only e helper de fetch de commit | Eventos de instalação/repositório processados ponta a ponta, credencial/token entregue no claim real, onboarding/autosserviço |
| Scanners | gitleaks, Trivy, OSV-Scanner, Semgrep 1.183.0 com regras próprias; normalização e mascaramento | Orquestração real dos scanners em jobs de produção. `runSemgrep` não tem call site no worker do repositório |
| Agente e skills | Pi fixado, launcher com allowlist, isolamento de ambiente/config, `hive-review`, skills de classes/controles/linguagens | Worker selecionando e carregando skills em fluxo real; skill `hive-fix` não integrada |
| Sandbox | Construtor de argumentos Podman, limites, diretório temporário e helpers de descarte | Imagem de serviço, execução validada em Linux rootless e política funcional de ANALYZE→proxy. Atualmente ANALYZE ainda usa `--network=none` |
| Console | Telas e componentes React/Vite para jobs, findings, relatórios, repositórios e créditos | Integração com API: as telas citadas consomem mocks e não criam/enfileiram jobs reais |
| Créditos/LLMOps | Ledger, reserva/débito, medição e métricas/alertas básicos | Gateway, faturamento e comprovação operacional ponta a ponta |
| Deploy | Terraform para duas VPS Hetzner e baseline de firewall/host; PostgreSQL/Redis previstos no host | Imagens/deploy da aplicação, gestão/rotação de segredos, atualização/rollback e ensaio de produção |
| Privacidade/remoção | Decisão aprovada para limpeza automática e exclusão coordenada; alguns helpers de descarte | Endpoint/fluxo idempotente de exclusão de dados persistidos e comprovação coordenada VPS B/VPS A |
| Qualidade | CI com lint/testes/build, Postgres de serviço, scanners de segredo/SAST e validação Terraform/nftables | Execução end-to-end real e confirmação dos checks remotos em PR. Além disso, `bun run build` aponta para `src/index.ts`, que atualmente só exporta `hello()`; não produz o servidor iniciado por `src/main.ts` |

## 8. Arquitetura de referência

### Plano de controle — VPS A

- NestJS: API, console e orquestração.
- PostgreSQL: estado durável, tenancy, fila, findings, créditos, auditoria e métricas.
- Redis é previsto para funções auxiliares/limitação, mas não substitui Postgres como estado principal.
- Publisher separado: credencial de escrita somente no momento aprovado do Gate 3.
- VPS A é stateful; Terraform tem proteção de exclusão/rebuild e backups do provedor, mas isso não substitui backup/restauração de banco testados.

### Plano de execução — VPS B

- Worker que reivindica jobs pela API mTLS.
- FETCH, sandbox de scanners/análise e proxy de inferência; deve ser descartável/reconstruível.
- Token de leitura limitado ao repositório/job; token de escrita nunca deve estar no worker.
- Container de auditoria descartável por job, sem socket do Podman e sem acesso direto ao banco.

### Fronteiras de rede

- FETCH: somente GitHub.
- SCAN: sem rede.
- ANALYZE: somente proxy de inferência, sem acesso geral à Internet, metadata, Postgres/Redis ou serviços do host.
- PUBLISH: executado no plano de controle com token de escrita mínimo, após Gate 3.

A política está descrita em Terraform/nftables, mas a eficácia real precisa ser provada com Podman rootless no Linux de produção. A IaC atual provisiona a base de hosts; o próprio template da VPS A declara que o deploy da aplicação é separado.

## 9. Requisitos não funcionais e segurança

- **Isolamento de tenant:** RLS habilitada e forçada em tabelas de dados do cliente; consultas devem definir `app.tenant_id` com `SET LOCAL` dentro da transação.
- **Agente restrito:** sem shell, rede direta ou instruções vindas do repositório; ferramentas/skills explícitas, input estruturado e limites por job.
- **Segredos:** nunca em logs, imagem, argumento de processo ou finding; evidência de segredo mascarada antes da persistência e criptografada quando armazenada.
- **Rede:** regra por estágio, default-deny, sem acesso ao plano de controle a partir do sandbox.
- **Recursos:** CPU, memória/swap, PIDs, disco temporário, timeout e tetos de tokens/turnos.
- **Auditoria:** ações de usuário/operador/sistema/agente registradas; trilha encadeada por hash e ledger append-only.
- **Privacidade:** limpeza automática; exclusão pedida só é concluída após confirmação; documentar dados append-only e limitações de apagamento físico de SSD.
- **Recuperação:** definir RPO/RTO, backup consistente fora da VPS A, ensaio de restore e runbook antes de cliente externo.
- **Acessibilidade:** console com estados por texto, contraste/foco e severidade não dependente só de cor.
- **Integridade:** migrations reversíveis, artefatos versionados por digest, SBOM e processo de rollback.

## 10. Métricas de sucesso

### Qualidade do produto

- Precisão/recall por classe de finding, scanner, modelo, prompt e skill, medidos em repositórios de teste autorizados.
- Taxa de falsos positivos confirmada por revisão humana.
- Taxa de finding que desaparece no re-scan após correção; taxa de PR aprovada/rejeitada.
- Cobertura explicitada por linguagem/skill; nenhuma alegação de “cobertura total” baseada apenas no Top 10.

### Operação e custo

- Tempo de fila e duração por estágio; sucesso/falha/retry/cancelamento.
- Tokens, cache, turnos e custo por job/etapa/modelo/skill.
- Percentual de jobs com descarte confirmado, falha de cleanup, alerta e restauração exercitada.
- Vazamentos de segredo/código em logs/findings devem permanecer em zero nos testes de release.

## 11. Dependências externas

- GitHub App e webhooks, com instalação por repositório e permissões mínimas.
- Provedor de inferência, acessado pelo proxy HIVE; chave fica fora do sandbox.
- Hetzner Cloud para VPS e firewall.
- PostgreSQL; Redis conforme uso definido.
- Fontes de bases offline dos scanners; pipeline de atualização separado da execução do job.
- Gateway de pagamento e serviço fiscal na fase de autosserviço, ainda a integrar/decidir.

## 12. Prontidão para lançamento e Jira

### Tarefas novas registradas

| Jira | Tema | Prioridade/etapa |
|---|---|---|
| [KAN-95](https://hive-sec-agent.atlassian.net/browse/KAN-95) | Integrar Review ponta a ponta no worker de produção | Alta, F1 |
| [KAN-96](https://hive-sec-agent.atlassian.net/browse/KAN-96) | Exclusão idempotente e confirmada por job | Alta, F1 |
| [KAN-97](https://hive-sec-agent.atlassian.net/browse/KAN-97) | Empacotar/deploy imutável e rollback | Alta, F1 |
| [KAN-98](https://hive-sec-agent.atlassian.net/browse/KAN-98) | Validar Podman rootless/rede em Linux | Alta, F1 |
| [KAN-99](https://hive-sec-agent.atlassian.net/browse/KAN-99) | Backup, restauração e runbook operacional | Alta, F1 |
| [KAN-100](https://hive-sec-agent.atlassian.net/browse/KAN-100) | Integrar Fix, reverificação e publisher | Média, F2 |

### Trabalho existente a concluir (não duplicado neste PRD)

- **KAN-71–73:** evidência de isolamento na trilha; Fix/Gate 3 e status/link da PR.
- **KAN-75–78:** login do cliente, conectar/desconectar repositórios e Review de autosserviço.
- **KAN-83–84:** pagamentos, recarga e notas fiscais.
- **KAN-18:** termos, DPA, privacidade e requisitos jurídicos/fiscais.
- **KAN-14:** conjunto de testes de segurança como condição de release.

### Critério mínimo de go-live

Não abrir para clientes externos até que (a) um job real atravesse API/fila/worker/scanners/IA/resultado/cleanup; (b) o sandbox e a rede sejam comprovados em Linux; (c) o build/deploy use um entrypoint real do servidor (o alvo atual `src/index.ts` é apenas um placeholder), com rollback e gestão de segredos ensaiados; (d) exclusão, backup e restore funcionem; (e) autenticação/tenant/GitHub estejam completos para o escopo de lançamento; (f) testes E2E e CI estejam verdes; e (g) termos, DPA e política de retenção estejam aprovados.

Para reduzir risco, é possível decidir um **piloto privado de auditoria somente leitura** antes de habilitar Fix, autosserviço e pagamento. Essa decisão de escopo deve ser explícita; não reduzir controles de isolamento ou proteção de dados.

## 13. Decisões ainda necessárias

- Escopo exato do piloto e quais fases entram no primeiro lançamento.
- RPO/RTO, SLO/disponibilidade, política de retenção e canal de alertas/on-call.
- Papéis por tenant, onboarding e processo de revogação GitHub.
- Critérios de elegibilidade do Fix, tamanho permitido do diff e operação do Gate 3.
- Gateway de pagamento/fiscal, quando F3 entrar no lançamento.
- Linguagens/frameworks suportados e limiares de precisão/recall por classe.

## 14. Referências internas

- `README.md` — visão atual do produto e arquitetura.
- `docs/requisitos/HIVE Code Audit — Especificação Técnica de Implementação v2.0.md` — fonte normativa de requisitos.
- `docs/requisitos/HIVE — Requisitos da Interface.md` — funcionalidades e experiência planejada.
- `docs/uml/01-componentes.puml`, `02-implantacao.puml`, `03-sequencia-job.png`, `04-maquina-estados-job.puml`, `07-classes-dominio.puml`.
- `db/migrations/` — fonte de verdade do ERD físico implementado.
- `leia aqui/ERD.md` e `leia aqui/ERD.mmd` — documentação detalhada do esquema atual.
