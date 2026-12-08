# D-25 — Licença open source do HIVE Code Audit

KAN-105 · 2026-12-08 · Status: **proposta (aguardando decisão da equipe)**

Esta ADR compara opções e não escolhe licença. Não cria `LICENSE` nem `NOTICE` e não altera `README.md`, `package.json` ou `third-party/*`. Nada aqui é parecer jurídico. Os pontos que dependem de um parecer estão marcados como **(parecer jurídico)**.

## Contexto

O HIVE Code Audit será publicado como **open source self-hosted**, sem venda e sem SaaS comercial operado pela HIVE. Hoje o `package.json` da raiz tem `"private": true` e não declara campo `license`; o repositório não tem arquivo `LICENSE`.

O que seria publicado sob a licença escolhida:

- API NestJS/Bun e domínio (`src/app/`, `src/main.ts`);
- worker/runner e helpers de execução (`src/runner/`, `src/scanners/`, `src/pi-runner/`, `src/runtime/`, contrato gRPC em `proto/runtime/v1/`);
- CLI `hive` (planejada; não encontrei pacote ou `bin` com esse nome no repositório em 2026-12-08);
- console React/Vite (`apps/console/`);
- regras Semgrep próprias (`src/scanners/semgrep-rules.yml`, D-24);
- skills `skills/hive-*` (D-22, D-23);
- migrações PostgreSQL (`db/migrations/`);
- IaC (`infra/`: Terraform, cloud-init, regras de rede).

Regras e skills são texto/configuração, não só código. A licença escolhida vale para elas também, salvo decisão explícita de licenciar esses diretórios à parte (ver "Itens a decidir junto").

## Opções comparadas

### Apache-2.0

- **Permite:** usar, modificar, redistribuir e sublicenciar, inclusive em produto fechado e uso comercial.
- **Obriga:** entregar cópia da licença; manter avisos de copyright, patente e atribuição; marcar arquivos modificados; repassar o conteúdo do `NOTICE`, se existir. Não obriga a publicar código modificado.
- **Patente:** concessão explícita de licença de patente de cada contribuidor sobre a própria contribuição (seção 3). A licença de patente termina para quem mover ação alegando que o projeto infringe patente.
- **Marca:** não concede uso de marca (seção 6). O nome "HIVE" continua protegido à parte.
- **Serviço hospedado por terceiros:** permitido sem nenhuma obrigação de abrir modificações. Um terceiro pode oferecer o HIVE modificado como serviço fechado.
- **Contribuições:** a seção 5 diz que contribuições enviadas ao projeto entram sob a própria Apache-2.0, salvo acordo diferente. Isso cobre a entrada sem exigir CLA, mas não autoriza trocar a licença depois.
- **Adoção por empresas:** costuma ser aceita sem revisão especial; a própria política do projeto (`license-policy.json`) já a permite para dependências.

### AGPL-3.0-or-later

- **Permite:** usar, modificar e redistribuir, inclusive comercialmente, desde que as obrigações abaixo sejam cumpridas.
- **Obriga:** quem distribuir o programa ou obra derivada deve fazê-lo sob a AGPL, com código-fonte correspondente. Pela seção 13, quem **modificar** o programa e deixar usuários interagirem com ele pela rede deve oferecer a esses usuários o código-fonte da versão modificada.
- **Patente:** concessão explícita de licença de patente pelos contribuidores (seção 11), com cláusulas contra acordos discriminatórios de patente.
- **Serviço hospedado por terceiros:** permitido, mas quem oferecer versão modificada como serviço precisa publicar as modificações aos usuários desse serviço. Não impede o serviço; impede que ele seja fechado.
- **Uso interno self-hosted:** o alcance da seção 13 quando só funcionários de uma empresa usam a instância (são "usuários interagindo remotamente"?) é ponto recorrente de dúvida **(parecer jurídico)**.
- **Contribuições:** sem CLA, o projeto vira uma colcha de direitos autorais sob AGPL; a HIVE também fica presa às obrigações da AGPL sobre o código de terceiros que aceitar.
- **Adoção por empresas:** muitas empresas proíbem AGPL por política interna (o próprio `license-policy.json` deste repositório faz isso para dependências). Isso tende a reduzir adoção e contribuições corporativas.
- **"or-later":** permite que usuários adotem versões futuras da AGPL publicadas pela FSF. A alternativa `AGPL-3.0-only` fecha essa porta.

### MIT

- **Permite:** usar, copiar, modificar, mesclar, publicar, distribuir, sublicenciar e vender cópias, sem restrição de uso.
- **Obriga:** manter o aviso de copyright e o texto da licença nas cópias ou partes substanciais.
- **Patente:** não tem concessão explícita de patente. Se há licença implícita de patente, e qual o alcance, depende de jurisdição **(parecer jurídico)**.
- **Serviço hospedado por terceiros:** permitido sem nenhuma obrigação, igual à Apache-2.0.
- **Contribuições:** licença curta e conhecida; sem cláusula sobre contribuições, a entrada sob MIT depende de convenção (inbound = outbound) ou de DCO/CLA.
- **Adoção por empresas:** a mais simples de aprovar; é a licença de 190 dos 279 componentes do inventário atual.

## Tabela comparativa

| Dimensão | Apache-2.0 | AGPL-3.0-or-later | MIT |
|---|---|---|---|
| Tipo | Permissiva | Copyleft forte com cláusula de rede | Permissiva |
| Uso comercial/fechado de derivado | Permitido | Permitido só com código aberto sob AGPL | Permitido |
| Obrigação principal | Licença, avisos, `NOTICE`, marcar mudanças | Fonte correspondente sob AGPL na distribuição e no uso modificado via rede | Aviso de copyright e licença |
| Concessão de patente | Explícita (seção 3), com término por litígio | Explícita (seção 11) | Ausente no texto |
| Marca | Excluída expressamente (seção 6) | Pode-se recusar direitos de marca (seção 7) | Silente |
| Terceiro oferecendo como serviço | Pode fechar as modificações | Deve oferecer o fonte modificado aos usuários do serviço | Pode fechar as modificações |
| Contribuições | Seção 5 define a licença de entrada | Entram sob AGPL; sem CLA, relicenciar exige todos os autores | Sem cláusula; depende de DCO/CLA ou convenção |
| Adoção por empresas | Alta | Baixa a média (bloqueio frequente por política) | Alta |
| Compatível com as dependências atuais (ver abaixo) | Sim | Sim, para as permissivas; LGPL do Semgrep não é linkada | Sim |
| Muda `license-policy.json`? | Não | Recomendável revisar (ver abaixo) | Não |

## Compatibilidade com o que já existe

Dados conferidos em 2026-12-08 com `bun run supply-chain` (saída temporária fora do repositório: `279 components, 0 not approved`) e com `third-party/components.json`.

### Dependências npm do SBOM

O inventário tem 279 componentes: 274 pacotes npm do `bun.lock` da raiz e 5 componentes de `third-party/components.json`. Contagem por licença:

| Licença | Só npm | Inventário inteiro |
|---|---|---|
| MIT | 188 | 190 (+ bun, gitleaks) |
| Apache-2.0 | 40 | 42 (+ trivy, osv-scanner) |
| ISC | 18 | 18 |
| BSD-3-Clause | 15 | 15 |
| MIT OR Apache-2.0 | 9 | 9 |
| BlueOak-1.0.0 | 2 | 2 |
| Unlicense | 1 | 1 |
| 0BSD | 1 | 1 |
| LGPL-2.1-or-later | 0 | 1 (semgrep) |

Os números do levantamento (MIT 190, Apache-2.0 42) batem com o **inventário inteiro**, não só com npm. Todas as licenças npm são permissivas e compatíveis com as três opções. O motor Pi (`@earendil-works/pi-agent-core`, `pi-ai`, `pi-codemode`, `pi-coding-agent`, `pi-mcp`, `pi-telemetry`, `pi-tui`, versão 1.3.0) é MIT.

**Lacuna:** `scripts/supply-chain.ts` lê só o `bun.lock` da raiz. As dependências do console (`apps/console/bun.lock`) **não** estão no SBOM e não foram conferidas nesta ADR. Antes de publicar, é preciso levantar essas licenças também.

Na distribuição, qualquer opção exige manter os avisos de licença das dependências (MIT, BSD, ISC, Apache-2.0 etc.) quando elas forem empacotadas, por exemplo no bundle do console.

### Binários externos (`third-party/components.json`)

| Componente | Versão | Licença | Relação com o HIVE |
|---|---|---|---|
| gitleaks | 8.30.1 | MIT | Processo externo |
| trivy | 0.72.0 | Apache-2.0 | Processo externo |
| osv-scanner | 2.7.0 | Apache-2.0 | Processo externo |
| semgrep | 1.183.0 | LGPL-2.1-or-later | Processo externo, não linkado (D-24) |
| bun | latest-stable | MIT | Runtime |

Os scanners são chamados como processos separados e não são distribuídos dentro do código do HIVE. Se uma imagem de container os empacotar junto, a imagem passa a redistribuir esses binários, e as obrigações de cada licença (inclusive oferecer o fonte do Semgrep pela LGPL) valem para a imagem **(parecer jurídico sobre o formato da oferta de fonte)**. Para a licença de saída do código do HIVE, chamar um processo externo não cria obra derivada do Semgrep no entendimento usual, mas isso também é ponto para o parecer.

### Skills e regras

- Skills `skills/hive-*` e regras de `src/scanners/semgrep-rules.yml` são texto próprio, sem cópia de fontes CC BY-SA (D-22, D-23, D-24). Por isso não herdam share-alike e podem ir sob qualquer uma das três licenças.
- Onde houver reprodução de texto do CWE (MITRE), o aviso de copyright e a licença do CWE continuam obrigatórios (D-22, item 5), seja qual for a licença do HIVE. Citar só o identificador (CWE-89) não reproduz texto.
- Skills de terceiros (D-23) só entram com licença permissiva e arquivo de licença; isso continua compatível com as três opções.

### `license-policy.json` nega AGPL/GPL

A lista `denied` de `third-party/license-policy.json` bloqueia `AGPL-3.0*`, `GPL-2.0` e `GPL-3.0` para **dependências que entram no produto**. É política de **entrada**: controla o que o HIVE consome, não a licença que o HIVE dá ao próprio código. Ela não impede, por si só, escolher uma licença de saída copyleft. O pacote raiz não é avaliado pelo inventário como dependência.

Se a equipe escolher AGPL-3.0-or-later, a política mudaria assim:

- O motivo atual ("network copyleft") deixa de ser incompatibilidade técnica, porque dependências AGPL-3.0/GPL-3.0 seriam compatíveis com a saída AGPL. Manter o bloqueio passaria a ser escolha (por exemplo, para deixar aberta uma troca futura de licença), e o motivo no arquivo deveria dizer isso.
- `GPL-2.0-only` continuaria incompatível com (A)GPL-3.0 e deveria seguir negada; `GPL-2.0-or-later` e `LGPL-*` precisariam de regra própria.
- O critério de D-23 que exclui skills GPL/AGPL poderia ser revisto pelo mesmo motivo.
- Essas mudanças ficam para ticket próprio; esta ADR não altera `third-party/*`.

Com Apache-2.0 ou MIT, a política atual não precisa mudar: ela já impede a entrada de código cuja licença obrigaria o projeto inteiro a virar copyleft.

## Riscos

| Opção | Riscos |
|---|---|
| Apache-2.0 | Terceiro pode oferecer o HIVE (ou um fork modificado) como serviço fechado, sem devolver melhorias. Exige disciplina com `NOTICE` e com a marcação de arquivos modificados. |
| AGPL-3.0-or-later | Afasta parte da adoção corporativa e das contribuições de empresas. Dúvida recorrente sobre a seção 13 em uso interno **(parecer jurídico)**. Obriga a HIVE a cumprir a própria AGPL sobre código de terceiros aceito. "or-later" delega à FSF o texto de versões futuras. |
| MIT | Mesmo risco de serviço fechado da Apache-2.0. Sem concessão explícita de patente, contribuidor ou usuário fica sem a proteção da Apache-2.0 **(parecer jurídico)**. |
| Todas | Trocar a licença depois exige acordo de todos os detentores de direitos autorais das contribuições, ou um CLA que dê esse direito à HIVE. Passar de permissiva para copyleft em versões novas é mais simples do que o caminho inverso, mas o código já publicado continua sob a licença antiga **(parecer jurídico)**. Dependências do console ainda não inventariadas podem trazer surpresa. |

## Itens a decidir junto

1. **CLA ou DCO.** DCO (assinatura `Signed-off-by` no commit) é leve e não dá à HIVE direito de relicenciar. CLA dá esse direito, mas cria atrito para contribuidores e precisa de texto redigido ou revisado pelo jurídico. Com AGPL, CLA é o que permitiria mudar a licença no futuro.
2. **Arquivo `NOTICE`.** Obrigatório na prática com Apache-2.0 (atribuição do projeto e avisos de terceiros); opcional com MIT e AGPL. Também é lugar natural para o aviso do CWE e para a lista de binários externos com suas licenças.
3. **Cabeçalho SPDX nos arquivos** (`// SPDX-License-Identifier: <id>` e equivalente em YAML, SQL, Markdown e Terraform). Facilita SBOM e conferência automática. Decidir se é obrigatório em arquivos novos e se haverá passada única nos existentes.
4. **Licença separada para conteúdo?** Decidir se skills, regras e docs seguem a mesma licença do código ou outra (por exemplo, CC BY-4.0 para docs). Mesma licença é mais simples.
5. **Marca "HIVE".** Política de uso do nome independente da licença do código.
6. **Inventário do console.** Incluir `apps/console/bun.lock` no SBOM antes de publicar.

## Recomendação do autor da ADR

> **Recomendação, não decisão:** Apache-2.0, com DCO, arquivo `NOTICE` e cabeçalho SPDX em arquivos novos.

Justificativa: o HIVE é ferramenta de segurança self-hosted que empresas instalam no próprio ambiente, e a adoção depende de passar por revisão jurídica corporativa (a própria política deste repositório bloquearia uma dependência AGPL). A Apache-2.0 tem concessão explícita de patente, que falta à MIT, e é compatível com todo o inventário atual sem mudar `license-policy.json`. O custo é aceitar que um terceiro possa oferecer o HIVE como serviço fechado. Se a equipe considerar esse risco inaceitável, a alternativa coerente é AGPL-3.0-or-later **com CLA**, aceitando menor adoção corporativa e revisando a política de entrada.

## Decisão

Pendente — aguardando escolha da equipe.

## Fontes

- Apache License 2.0: `https://opensource.org/license/apache-2-0` · SPDX `https://spdx.org/licenses/Apache-2.0.html` · texto oficial `https://www.apache.org/licenses/LICENSE-2.0`.
- GNU Affero General Public License v3.0: `https://opensource.org/license/agpl-v3` · SPDX `https://spdx.org/licenses/AGPL-3.0-or-later.html` · texto oficial `https://www.gnu.org/licenses/agpl-3.0.html`.
- MIT License: `https://opensource.org/license/mit` · SPDX `https://spdx.org/licenses/MIT.html`.
- Compatibilidade entre licenças (FSF): `https://www.gnu.org/licenses/license-list.html`.
- Developer Certificate of Origin: `https://developercertificate.org/`.
- Especificação de identificadores SPDX: `https://spdx.dev/learn/handling-license-info/`.
- [D-22 — Base normativa da metodologia de revisão](D-22-base-normativa.md).
- [D-23 — Skills de terceiros do skills.sh no pool inicial](D-23-skills-de-terceiros.md).
- [D-24 — Semgrep CE como mecanismo adicional de SAST](D-24-semgrep-sast.md).
- Dados do repositório: `third-party/license-policy.json`, `third-party/components.json`, saída de `bun run supply-chain` em 2026-12-08.
