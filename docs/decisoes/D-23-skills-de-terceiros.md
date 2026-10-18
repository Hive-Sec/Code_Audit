# D-23 — Skills de terceiros do skills.sh no pool inicial

KAN-58 · 2026-10-18 · Status: **proposta**, aguardando decisão do Ysrael

Dados em `third-party/skills-candidates.json` (conferidos por `tests/supply-chain/skills-candidates.test.ts`).

## Critério de aceitação proposto

Uma skill só entra no pool se cumprir todos os pontos:

1. **Licença** da lista permitida de `third-party/license-policy.json` (MIT, Apache-2.0, BSD, ISC e afins), com **arquivo de licença no repositório** no commit fixado. Linha no README, sem arquivo, não vale.
2. **Fora:** copyleft e share-alike (CC BY-SA, GPL, AGPL), código-fonte disponível mas não aberto (FSL, BUSL) e repositório sem licença.
3. **Autor identificável** e repositório não arquivado, com commit nos últimos 12 meses.
4. **Conteúdo lido por inteiro** por uma pessoa, mais uma busca automática por instruções para ignorar regras, rede, execução e telemetria. Uma skill é instrução que o agente segue: alteração depois da revisão equivale a injeção.
5. **Commit fixado** (40 caracteres) e cópia para o pacote Pi com `--copy`; no job não há `npx skills` nem rede.
6. **Adaptação à allowlist** (seção 9.1): sem Bash, sem scripts, sem delegação a outros agentes, sem segredos (gitleaks é a única fonte).
7. **T-23** antes de produção; origem e versão vão nos metadados do finding (RF-IA-15) e no inventário (RS-07).

## Lista curta (pronta para copiar, com adaptação listada em cada item)

| Linguagem | Skill | Licença | Situação |
|---|---|---|---|
| TypeScript | `typescript-security-review` (giuseppe-trisciuoglio/developer-kit, MIT, 360 estrelas, repositório ativo em 2026-09) | MIT | **Recomendada.** Exige adaptação: remover Bash e `npm audit`, remover a delegação ao agente `typescript-security-expert`, trocar Top 10 de 2021 por 2025. |
| Python | `python-security-scan` (sugarforever/01coder-agent-skills, MIT, 137 estrelas, ativo em 2026-06) | MIT | **Recomendada com ressalvas.** Descartar `scripts/` e a verificação de segredos; adaptar o relatório para `finding_record`. |
| Go | `golang-security` (samber/cc-skills-golang, MIT, 3506 estrelas, ativo em 2026-10) | MIT | **Recomendada.** Conteúdo (fronteira de confiança, DREAD) é bom, mas a lista de ferramentas original (Bash, Agent, WebFetch/WebSearch, worktree) excede toda a allowlist da seção 9.1; remover por completo e manter só o texto de conhecimento. |
| Ruby | `security-check` (igmarin/rails-agent-skills, MIT, 27 estrelas, ativo em 2026-09) | MIT | **Recomendada.** Já é leitura só, exploração tratada como hipotética, segredo nunca reproduzido no achado — perto do nosso formato. Só mapear a severidade e trocar referências cruzadas. |
| Python | `security-antipatterns-python` (subhashdasyam, 5 estrelas, 1 mês de atividade) | só linha no README | **Condicional:** guia de geração de código (leitura apenas), bom para o modo Fix, mas sem arquivo LICENSE. Só entra se o autor o acrescentar. |

## Referência de apoio, cruzada entre linguagens (não é uma skill por si)

| Fonte | Papel |
|---|---|
| `memory-safety-patterns` (wshobson/agents, MIT) | Padrões RAII, posse e ponteiro inteligente; material de apoio das futuras `hive-lang-rust` e `hive-lang-cpp`. |
| `agentops-security` (boshu2/agentops, Apache-2.0) | Não entra como skill (depende de scripts e esquema de artefato próprios), mas o desenho do processo — ledger de cobertura por classe, achado provado versus suspeito, falha aberta, identidade emprestada — é referência de boa qualidade para desenhar a `hive-review` (método). |

## Avaliado por inteiro e mantido como referência, não como skill copiável

`jeffallan/claude-skills` (MIT, 11920 estrelas, ativo em 2026-10) tem 25 skills de "especialista de linguagem", uma por combinação: Java/Spring, C#/.NET, Go, Rust, PHP/Laravel, Ruby/Rails, Kotlin, Swift, C++, Python/Django/FastAPI, TypeScript/JavaScript/NestJS/Next.js/React/Vue/Angular, Flutter/React Native, SQL, WordPress. Li por inteiro seis delas (`java-architect`, `php-pro`, `cpp-pro`, `sql-pro`, `rust-engineer`, `vue-expert`); as outras dezenove só o cabeçalho, mais a varredura automática de instrução suspeita, rede e telemetria, sem ocorrência em nenhuma das 25.

As seis lidas por inteiro seguem o mesmo modelo, de um único autor: fluxo de "implementar funcionalidade", lista MUST DO / MUST NOT DO, exemplo de código, sem instrução suspeita. Isso respondeu a pergunta que faltava: são skills para **gerar** código, não para revisar. Adaptá-las para a postura de revisão de segurança da `hive-lang-*` seria reescrever o conteúdo quase por inteiro — o que a D-23 trata como autoria nova, não como adaptação de uma skill existente (diferente do caso das cinco recomendadas acima, que já nascem como revisão e só perdem a ferramenta fora da allowlist).

**Decisão:** não entram no pool como skill copiada. Ficam como referência de API de interesse e armadilha comum para quando a HIVE escrever a `hive-lang-java`, `hive-lang-csharp`, `hive-lang-rust`, `hive-lang-php`, `hive-lang-kotlin`, `hive-lang-swift`, `hive-lang-cpp` e `hive-lang-sql` em texto próprio.

## Avaliada e descartada como fonte (não por falta de licença)

`Hive-Sec/Hive-ciber-agent` (fork privado, MIT via `yaklang/hack-skills`, aviso de copyright preservado) é um conjunto de skills de **pentest ativo**: exploração de kernel, de Active Directory, de binário, de rede. Mesmo as skills de API e aplicação (`api-authorization-and-bola`, `idor-broken-object-authorization`, `business-logic-vulnerabilities`, `jwt-oauth-token-attacks`, `dependency-confusion`, `insecure-source-code-management`) são roteiros de teste contra um alvo ao vivo — sondar caminho, repetir requisição com outro token, pagar o fluxo de prêmio — não revisão estática de código. Isso não cabe no Pi, que não tem rede nem bash (RNF-04/05, seção 9.1).

Proposta: usar como **fonte de taxonomia na D-22**, citada por nome da classe (BOLA/BFLA, lógica de negócio, confusão de JWT, confusão de dependência, exposição de `.git`) e reescrita em texto próprio pela HIVE quando as `hive-vuln-*` cobrirem essas áreas — nunca copiada.

## Rejeitadas

| Skill | Motivo |
|---|---|
| `trailofbits/skills` | CC BY-SA 4.0: obrigaria a abrir as skills da HIVE. |
| `getsentry/warden` | FSL-1.1-ALv2 restringe uso concorrente; a HIVE vende revisão de código. Só com parecer jurídico. |
| `bromanko/llm-agents` | Sem licença declarada. |

## Limites desta avaliação

- Das cinco recomendadas, li por inteiro o `SKILL.md` e as referências de cada uma; a qualidade dos achados que produzem só o T-23 mede.
- A maioria dos repositórios é de pessoa física, com um único mantenedor. Por isso a regra de copiar e fixar o commit: o pacote da HIVE não depende de o repositório continuar existindo.
- O pacote de 25 skills do `jeffallan/claude-skills` amplia bastante a cobertura de linguagem (ampliação pedida pelo Ysrael em 2026-10-18), mas segue pendente de leitura completa; não é uma aprovação.
- Não busquei skills para todos os frameworks possíveis; priorizei o que apareceu nas buscas com licença aberta e atividade recente.

## Resultado da revisão completa (KAN-58, 2026-10-18)

As nove skills `hive-vuln-*` da seção 9.7 (XSS, injeção SQL, injeção de comando, travessia de caminho, SSRF, desserialização, CSRF, lógica de negócio, backdoor) estão escritas em `skills/hive-vuln-*/SKILL.md`, em texto próprio, cada uma citando ASVS 5.0.0 (por capítulo), Top 10:2025 (por categoria) e CWE (por número), conforme a regra da D-22. Nenhuma copia terceiro; a leitura das candidatas desta página só informou o que cobrir, não o texto.

## Resultado da revisão completa (KAN-60, 2026-10-18)

As três skills `hive-control-*` da seção 9.7 (autenticação, autorização, validação de entrada) estão escritas em `skills/hive-control-*/SKILL.md`, no mesmo formato e regra de citação das `hive-vuln-*`. `hive-control-authorization` também serve de lente de revisão para o próprio código de `tenant_id`/RLS da HIVE (§7).

## Resultado da revisão completa (KAN-61, 2026-10-18)

`hive-lang-python` e `hive-lang-js-ts` (os dois stacks da D-06) estão escritas em `skills/hive-lang-*/SKILL.md`. Reconferi o conteúdo das duas candidatas recomendadas no commit fixado (não no HEAD, que já mudou de estrutura no caso da `typescript-security-review` — o commit fixado continua correto e acessível via `git show`/API do GitHub por SHA):

- `typescript-security-review` (commit `fe73fb3`): conteúdo é revisão real (JWT, SQL parametrizado, XSS, cabeçalhos), não só um script de orquestração; confirma a nota de adaptação já registrada (remover Bash/npm audit/delegação de agente, trocar Top 10).
- `python-security-scan` (commit `e51fb6e`): confirmado sem mudança desde a leitura original (mesmo SHA de blob no HEAD).

Nas duas, a adaptação descrita no registro (remover ferramenta fora da allowlist, trocar o formato de citação) se tornou, na prática, escrever o conteúdo de novo em texto próprio da HIVE — igual ao que já aconteceu com as `hive-vuln-*`/`hive-control-*`, nenhuma das quais é uma cópia literal de uma skill de terceiro. O papel real dessas duas candidatas foi informar quais APIs e armadilhas cobrir (JWT alg confusion, `.raw()`/`.extra()` do Django, `pickle`/`yaml.load` do Python), não fornecer texto para colar. Status no registro continua `shortlisted` porque a licença (MIT) permite cópia literal e isso pode valer para uma futura versão com mais fidelidade ao formato original; não resultou numa decisão de rebaixar para `reference-only` como o pacote do jeffallan, que é uma categoria de conteúdo diferente (gerar código, não revisar).

## Pendente

- Decisão do Ysrael sobre a lista final (as cinco recomendadas) e sobre quem faz a revisão de conteúdo antes de copiar para o pacote (D-23 pergunta quem).
- Pedir ao autor da `security-antipatterns-python` que acrescente o arquivo LICENSE, se quisermos usá-la.
- `hive-lang-*` para as demais linguagens (Go, Rust, PHP etc., seção 9.7) ainda não foi escrita; o shortlist de Go/Ruby (`golang-security`, `rails-security-check`) está reservado para esse trabalho futuro.
- T-23 (medição de qualidade real) ainda não rodou sobre nenhuma das skills HIVE escritas até agora.
