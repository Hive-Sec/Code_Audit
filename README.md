# HIVE Code Audit

Auditoria de segurança de código-fonte com IA e correção automatizada via Pull Request.

O produto entrega análise de segurança de repositórios GitHub, com varredura determinística (gitleaks, Semgrep com regras próprias da HIVE referenciadas a OWASP, controles selecionados do ASVS 5.0.0 e Cheat Sheets, Trivy, OSV-Scanner), triagem e análise por IA nos pontos críticos, e correção entregue em branches de segurança por meio de pull requests. Essas referências indicam cobertura heurística, não certificação nem conformidade integral.

## Arquitetura

| Componente | Onde | Papel |
|---|---|---|
| VPS A | API + banco | NestJS (Bun LTS), Postgres com RLS, identidade, cobrança, publisher de PR |
| VPS B | Runner | Sandbox sem rede, motor de revisão (Pi upstream + extensão `hive-scanners`), job em estágios |

Fluxo do job em cinco estágios, cada um com rede e credencial próprias:

```
FETCH (rede GitHub) → SCAN (sem rede) → ANALYZE (só proxy de inferência) → PUBLISH (VPS A) → CLEANUP
```

O agente não tem shell, rede nem escrita no repositório do cliente: só ferramentas de leitura (`read`, `grep`, `find`, `ls`) e as da extensão, com `tool_call` hook bloqueando o resto.

## Stack

- **SaaS**: NestJS em Bun LTS
- **Motor de revisão**: Pi upstream (versão fixada) + extensão própria + skills de auditoria
- **Scanners**: gitleaks, Semgrep com regras locais da HIVE (heurísticas referenciadas a OWASP Top 10 Web 2025, API Security Top 10 2023, ASVS 5.0.0 e Cheat Sheets), Trivy e OSV-Scanner (bases offline)
- **Banco**: Postgres com row-level security por tenant
- **CI**: GitHub Actions + Bun

## Como rodar

```bash
bun install --ignore-scripts
bun run lint     # biome check .
bun run test     # bun test
bun run build    # bun build ./src/index.ts --outdir ./dist
```

## CI

Pipeline em `.github/workflows/ci.yml` — roda em todo PR e push na `main`:

1. Setup Bun LTS
2. Cache de dependências (`~/.bun/install/cache`)
3. Install com `--frozen-lockfile --ignore-scripts`
4. Lint → Test → Build

## Documentos de referência

- `docs/requisitos/HIVE Code Audit — Especificação Técnica de Implementação v2.0.docx`
- `docs/requisitos/SecOps HIVE_anl_codigo.docx` (projeto v1.7)

Decisões e faseamento acompanhados no Jira (projeto KAN "Desenvolvimento HIVE").
