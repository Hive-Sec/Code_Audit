## HIVE — Requisitos da Interface

> Versão pública: conteúdo comercial e de estratégia de negócio removido para o repositório open source.

O ct 19, 2026 · @Ysrael

## Objetivo e escopo

O console web da HIVE precisa de 43 features, agrupadas em nove áreas, e sete decisões em aberto mudam a interface. A lista parte do Projeto HIVE Code Audit v1.7 (22/09/2026) e cobre o console web (componente C1 do documento): login, repositórios, jobs, findings, pull requests, relatório e créditos.

Fica fora a análise de infraestrutura e redes (RF-16, fase posterior) e o Sec-Agent, ferramenta interna que não integra o produto.

## Como ler as marcas:

- Origem: o requisito do documento do projeto (RF, RS ou RNF), a seção, ou a questão aberta (Q).

- [P]: proposta de engenharia que não consta no documento. Fica sujeita a aprovação da equipe, como o documento já faz com RS-06.

- Fase: F1 a F4, conforme a Seção 13 do documento.

## Fluxo do job e pontos de controle

O usuário decide em três pontos do job (escopo, execução e abertura da pull request) e em nenhum deles escreve comando livre: só aprova ou rejeita (RF-15, Seção 10.1).

## O usuério sé decide em trés pontos: escopo, e pull request

fluxo do job · 11 etapas, 3 gates


O Gate 1 confirma o escopo da varredura, o Gate 2 libera a execução do job e o Gate 3 aprova a pull request, restrita aos arquivos do finding e sem merge automático. O Gate 3 assume aprovação obrigatória; o documento deixa isso em aberto na Q2 (ver Decisões pendentes).

## Features

São 43 features em nove áreas. A fase indica quando a capacidade passa a existir no produto; a interface de autosserviço só chega na F3 (Seção 2.1), então na F1 e na F2 parte destes itens é atendida pela operação da instância.

## Conta e acesso

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 1 | Login no site do produto | RF-04 | F3 |
| 2 | Isolamento por cliente: cada pessoa vê apenas | RF-10, RS-02 F1 |   |
|   | repositórios, jobs e findings do próprio tenant |   |   |

## Repositórios

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 3 | Conectar repositório GitHub pela interface, por | RF-06, C2, Q7 | F3 |
|   | GitHub App instalado por repositório e com |   |   |
|   | permissão mínima |   |   |
| 4 | Lista de repositórios conectados, com status e | RF-06 | F3 |
|   | data da última varredura |   |   |
| 5 | Desconectar repositório e revogar o acesso | [P] | F3 |
| 6 Mensagens de erro claras para repositório |   | Seção 12 (teste de falha), | F1 |
|   | privado sem permissão, vazio ou extenso e para | Q5 |   |
|   | tecnologia não suportada |   |   |


## Varredura (o job)

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 7 | Botão Review: dispara a varredura em | RF-07, RF-14, Seção 10.4 | F1 |
|   | modo somente leitura |   |   |
| 8 | Configuração da varredura por seleção | Seção 10.1, RF-15 | F1 |
|   | estruturada (branch, caminhos), sem texto |   |   |
|   | livre |   |   |
| 9 | Gate 1: confirmação do escopo antes de | Seção 10.1 | F1 |
|   | qualquer execução |   |   |
| 10 Gate 2: confirmação para disparar a |   | Seção 10.1 | F1 |
|   | execução do job |   |   |
| 11 | Custo estimado em créditos exibido em | [P], depende de Q3 | F3 |
|   | cada gate |   |   |
| 12 | Etapas do job em tempo real: Escopo, | RF-07, RNF-01; nomes das | F1 |
|   | Varredura, Análise, Correção, Relatório | etapas [P] |   |
| 13 | Linha do tempo com as ações de cada | RNF-01, RS-06 (sugestão) | F1 |
|   | etapa (scan, leitura, análise, correção) |   |   |
| 14 | Log do runner somente leitura, | RS-06 (sugestão), Seção 14 | F1 |
|   | apresentável ao cliente |   |   |
| 15 | Estados do job: na fila, em execução, | C3; lista de estados [P] | F1 |
|   | aguardando aprovação, concluído, falhou |   |   |
| 16 | Retomada de job interrompido | C3 | F1 |
| 17 | Cancelar job em andamento | [P] | F1 |

## Findings

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 18 | Lista de findings com severidade, origem, | Seção 10.4 | F1 |
|   | arquivo e linha |   |   |
| 19 Card do finding: id, severidade, origem |   | Seção 10.4 | F1 |
|   | (gitleaks, Trivy, OSV-Scanner ou análise |   |   |
|   | própria), evidência, impacto, correção |   |   |
|   | proposta e confiança |   |   |


| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 20 | Evidência de segredo sempre mascarada, | Seção 10.3, RS-01 | F1 |
|   | com selo visível |   |   |
| 21 | Severidade indicada por palavra e por | [P] | F1 |
|   | forma, nunca só por cor |   |   |
| 22 Confiança baixa visível: dúvida vira |   | Seção 10.4 | F1 |
|   | confiança baixa, não afirmação |   |   |
| 23 | Filtros por severidade, origem e arquivo | [P] | F3 |
| 24 | Finding com origem múltipla quando a | [P], C13 | F1 |
|   | deduplicação juntou resultados de |   |   |
|   | scanners diferentes |   |   |
| 25 Achado de tentativa de prompt injection |   | Decisão pendente 3 (Seção | A |
|   | exibido ao cliente | 10.4) | definir |

## Correção e pull request

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 26 | Botão Fix: habilita o modo correção por ação | RF-08, RF-14, Seção | F2 |
|   | explícita do usuário | 10.4 |   |
| 27 Gate 3: aprovação da pull request, com branch de |   | RF-15, Seção 10.1, Q2 | F2 |
|   | segurança, arquivos do finding, custo e a indicação |   |   |
|   | de que nada é mesclado automaticamente |   |   |
| 28 | Rejeitar a correção proposta | RF-15 | F2 |
| 29 | Link e status da pull request aberta | RF-08 | F2 |

## Relatório

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 30 Relatório em três níveis: executivo, |   | RNF-03 (sugestão), C8 | F1; compliance |
|   | técnico e compliance |   | na F4 |
| 31 | Exportação em formato de | Seção 14, C8 | F1 |
|   | intercâmbio (SARIF/JSON) |   |   |


| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 32 | Relatório no idioma do cliente | Decisão pendente 1 | A definir |
|   |   | (Seção 10.4) |   |
| 33 Histórico de jobs e relatórios, com |   | [P] | F3 |
|   | reabertura somente leitura |   |   |

## Créditos e consumo

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 34 | Saldo de créditos visível | RF-05, RF-12 F3 |   |
| 35 | Removida na versão pública | — | — |
| 36 Histórico de consumo por job: tokens, tempo, |   | Seção 11, C9 | F3 |
|   | volume de código, findings e pull requests |   |   |
| 37 | Bloqueio por saldo insuficiente, com erro claro e | Seção 12 | F3 |
|   | sem consumo silencioso |   |   |
| 38 | Removida na versão pública | — | — |

## Confiança e segurança

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 39 Nenhum campo de texto livre que alcance o |   | RF-15 | F1 |
|   | agente |   |   |
| 40 | Segredo em claro nunca aparece em relatório, | Seção 10.4 (vedações), RS- | F1 |
|   | log ou mensagem | 01 |   |
| 41 | Indicação de que o runner executou sem rede e | [P], Seção 14, Q1 | F1 |
|   | de que o clone foi descartado |   |   |
| 42 | Trilha de auditoria por job, apresentável ao | RS-06 (sugestão), Seção 14 F1 |   |
|   | cliente |   |   |


## Operação da instância

| Nº | Feature | Origem | Fase |
| --- | --- | --- | --- |
| 43 | Painel do operador da instância para atribuir crédito | [P] F1 |   |
|   | manualmente e acompanhar jobs dos tenants |   |   |

## Requisitos transversais

Cinco regras valem para todas as telas, qualquer que seja a feature:

- 1. Só aprovação. Nenhuma tela tem campo de texto livre que chegue ao agente. As entradas permitidas são seleções estruturadas (repositório, branch, caminhos) (RF-15, RS-03).

- 2. Segredos mascarados. O valor de um segredo é mascarado antes de chegar à interface: ficam os 4 primeiros e os 2 últimos caracteres (Seção 10.3).

- 3. Severidade sem depender de cor. Cada severidade aparece com palavra e forma de ícone, e texto e controles mantêm contraste mínimo de 4,5:1 nos temas escuro e claro [P].

- 4. Idioma. O idioma da interface e do relatório está em aberto (decisões 7 e 1 da seção seguinte).

- 5. Base visual. O design system da HIVE traz tokens, componentes e a tela de job. Replit Agent e Devin servem de referência apenas para a estrutura da sessão (plano, progresso e log), sem o chat [P]. [URL 🔗](https://claude.ai/artifact/1gorxXDcQsqmmYiSdvMe8w)

## Decisões pendentes

Sete decisões em aberto mudam a interface. Até a equipe responder, o documento segue a premissa indicada em cada linha.

| Nº Decisão O que muda na Premissa adotada Origem interface |
| --- |
| 1 A pull request exige Define se o Gate 3 Gate 3 obrigatório Q2; RF-08 e aprovação ou abre existe RF-15 automaticamente? divergem |


| Nº Decisão |   | O que muda na | Premissa adotada Origem |   |
| --- | --- | --- | --- | --- |
|   |   | interface |   |   |
| 2 | Qual a unidade de | Define a | Custo exibido em | Q3 |
|   | crédito: repositório, | estimativa de | créditos, sem |   |
|   | volume de código, token, | custo nos gates e | unidade fixada |   |
|   | varredura ou pull | a tela de saldo |   |   |
|   | request? |   |   |   |
| 3 | O usuário pode | Pode contrariar a | Não previsto: o | RF-15 |
|   | dispensar um finding ou | regra de só | usuário só aprova |   |
|   | marcá-lo como falso | aprovar | ou rejeita a |   |
|   | positivo? |   | correção |   |
| 4 | A tentativa de prompt | Define a feature | Sem premissa; a | Decisão |
|   | injection entra no | 25 | feature fica “A | pendente 3 |
|   | relatório do cliente ou só |   | definir” | (Seção 10.4) |
|   | no log interno? |   |   |   |
| 5 | Quais tecnologias são | Define a | Sem premissa | Q5 |
|   | suportadas no | mensagem de |   |   |
|   | lançamento? | “não suportada” e |   |   |
|   |   | a validação ao |   |   |
|   |   | conectar |   |   |
| 6 | Quem usa o console: só | Define papéis e o | Painel interno | [P] |
|   | o usuário final ou | painel interno | separado para o |   |
|   | também quem opera a | (feature 43) | operador; sem |   |
|   | instância? Há vários |   | papéis por tenant |   |
|   | usuários por tenant, com |   |   |   |
|   | papéis? |   |   |   |
| 7 | Qual o idioma da | Define os textos e | Interface em | Decisão |
|   | interface e do relatório? | a feature 32 | inglês; relatório no | pendente 1 |
|   |   |   | idioma do cliente | (Seção 10.4) |
