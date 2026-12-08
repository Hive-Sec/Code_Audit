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

## Rodando os testes localmente

1. Instale as dependências respeitando o lockfile (mesmo comando do CI):

   ```bash
   bun install --frozen-lockfile --ignore-scripts
   ```

2. Gere os tokens do console (`apps/console/src/styles/tokens.css`). O arquivo é gerado, não versionado, e sem ele alguns testes da raiz falham:

   ```bash
   cd apps/console && bun run tokens && cd -
   ```

3. Aponte `TEST_DATABASE_URL` para um PostgreSQL 17 **de teste** (descartável). O nome do banco precisa conter `test`; sem a variável, os testes de banco são pulados. Exemplo genérico com Docker, usando credenciais locais de exemplo:

   ```bash
   docker run -d --name hive-pg-test -p 5432:5432 \
     -e POSTGRES_PASSWORD=<senha-local> -e POSTGRES_DB=hive_test postgres:17
   export TEST_DATABASE_URL="postgres://postgres:<senha-local>@127.0.0.1:5432/hive_test"
   ```

   Nunca aponte essa variável para um banco com dados reais: os testes aplicam migrações e escrevem dados.

4. Rode lint e testes:

   ```bash
   bun run lint
   bun test tests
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
