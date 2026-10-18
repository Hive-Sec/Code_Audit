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

## Lista curta

| Linguagem | Skill | Licença | Situação |
|---|---|---|---|
| TypeScript | `typescript-security-review` (giuseppe-trisciuoglio/developer-kit, MIT, 360 estrelas, repositório ativo em 2026-09) | MIT | **Recomendada.** Exige adaptação: remover Bash e `npm audit`, remover a delegação ao agente `typescript-security-expert`, trocar Top 10 de 2021 por 2025. |
| Python | `python-security-scan` (sugarforever/01coder-agent-skills, MIT, 137 estrelas, ativo em 2026-06) | MIT | **Recomendada com ressalvas.** Descartar `scripts/` e a verificação de segredos; adaptar o relatório para `finding_record`. |
| Python | `security-antipatterns-python` (subhashdasyam, 5 estrelas, 1 mês de atividade) | só linha no README | **Condicional:** guia de geração de código (leitura apenas), bom para o modo Fix, mas sem arquivo LICENSE. Só entra se o autor o acrescentar. |

## Rejeitadas

| Skill | Motivo |
|---|---|
| `trailofbits/skills` | CC BY-SA 4.0: obrigaria a abrir as skills da HIVE. |
| `getsentry/warden` | FSL-1.1-ALv2 restringe uso concorrente; a HIVE vende revisão de código. Só com parecer jurídico. |
| `bromanko/llm-agents` | Sem licença declarada. |

## Limites desta avaliação

- Foi um levantamento de busca e leitura, não uma auditoria completa: li os arquivos `SKILL.md` e as referências das três candidatas, mas a qualidade dos achados que elas produzem só o T-23 mede.
- Duas das três candidatas são de pessoas físicas, com um único mantenedor e atividade irregular. Por isso a regra de copiar e fixar: o pacote da HIVE não depende de o repositório continuar existindo.
- Não busquei skills para frameworks (NestJS, Django, FastAPI) em separado; as duas recomendadas já têm trechos por framework.

## Pendente

- Decisão do Ysrael sobre a lista e sobre quem faz a revisão de conteúdo (D-23 pergunta quem).
- Pedir ao autor da `security-antipatterns-python` que acrescente o arquivo LICENSE, se quisermos usá-la.
- A revisão de conteúdo que fiz é apoio: a regra pede revisão humana da equipe antes de copiar para o pacote.
