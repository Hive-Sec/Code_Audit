# D-19 — ORM do NestJS com RLS por transação e SKIP LOCKED

KAN-39 · 2026-10-18 · Status: **proposta**, aguardando confirmação do Ysrael

## Recomendação

**Kysely** (query builder sobre `pg`, MIT) com as migrações em SQL puro que já existem (KAN-40).

## O que foi comparado

PoC em `poc/d19` (isolada, fora do build e das dependências do produto; roda com `bun run poc:d19`). Cada ORM cumpre o mesmo contrato contra um Postgres 17 com RLS forçada, conectando como papel sem superusuário nem `bypassrls`. Cinco cenários por ORM:

1. `set_config('app.tenant_id', ..., true)` (= `SET LOCAL`) isola os tenants nas consultas feitas pelo próprio ORM.
2. Transação que esquece o tenant não enxerga nem grava nada.
3. O tenant não vaza para o próximo uso de uma conexão do pool (12 ciclos).
4. Transação revertida não deixa tenant para trás.
5. `FOR UPDATE SKIP LOCKED`: três claimers concorrentes sobre duas linhas recebem duas linhas distintas e um `null`.

Resultado: **20 de 20 passam**, os quatro cumprem. Controle negativo: trocar `true` por `false` em `set_config` (configuração de sessão) faz os testes de vazamento falharem, então eles detectam o erro.

| | Kysely 0.29 | Drizzle 0.45 | TypeORM 1.1 | Prisma 7.10 |
|---|---|---|---|---|
| Licença | MIT | Apache-2.0 | MIT | Apache-2.0 |
| `SKIP LOCKED` | nativo (`.forUpdate().skipLocked()`) | nativo (`.for('update', {skipLocked})`) | nativo (`setOnLocked('skip_locked')`) | **só SQL cru** (`$queryRaw`) |
| `SET LOCAL` na transação | `sql` na `trx` | `tx.execute(sql)` | `manager.query` | `$executeRaw` na `tx` |
| Esquema | tipos escritos à mão, sem geração | tabelas em TypeScript | entidades (aqui `EntitySchema`, sem decoradores) | arquivo `.prisma` + `prisma generate` |
| Migrações próprias | não (usa as nossas, em SQL) | `drizzle-kit`, concorre com as nossas | `typeorm migration`, concorre | `prisma migrate`, concorre |
| Peso | menor | médio | maior (`reflect-metadata`, muitos drivers) | maior (cliente gerado, adaptador `pg`) |

## Por que Kysely

- As migrações já são SQL puro, reversíveis e rodam no CI (KAN-40). Os outros três trazem a própria ferramenta de migração, que disputaria a fonte da verdade do esquema.
- A RLS vive no SQL e o `SET LOCAL` é uma instrução: um query builder fino deixa isso explícito, sem camada que decida quando abrir a transação.
- `SKIP LOCKED` nativo na fila (RF-JOB, E06) e `RETURNING`, sem SQL cru.
- Sem passo de geração de código e sem comportamento implícito (carregamento preguiçoso, cache de entidades) perto de dados de tenant.
- Custo: os tipos das tabelas são escritos à mão (ou gerados com `kysely-codegen`, não avaliado aqui).

Prisma fica em último: `SKIP LOCKED` só por SQL cru e o fluxo de geração e migração próprio.

## Esqueleto (`src/app`)

Módulos de configuração, banco, saúde, webhooks e jobs; `ValidationPipe` global com `whitelist` e `forbidNonWhitelisted`; `rawBody` ligado para assinar webhooks (`X-Hub-Signature-256` conferido sobre os bytes exatos, comparação em tempo constante); `TenantTx.run(tenantId, fn)` como única porta para dados de cliente, que recusa tenant fora do formato UUID.

Achados com o Bun 1.4.2:

- A injeção de dependência e o `ValidationPipe` funcionam (o Bun emite os metadados de tipo). Mesmo assim cada dependência usa `@Inject(...)` explícito, para não depender disso.
- A regra `useImportType` do Biome transforma `import { CreateJobDto }` em `import type`, o que apagaria a classe e quebraria a validação. Ela foi desligada em `biome.json`, junto com `noStaticOnlyClass` (idioma dos módulos dinâmicos do Nest).
- `tsc` continua sem rodar no projeto (`bun-types` não resolve): os tipos do esqueleto não foram checados pelo compilador, só pelo Bun.

## Pendente

- Confirmar a escolha (Kysely) ou pedir outra.
- Gerar os tipos do esquema a partir do banco (`kysely-codegen`) em vez de à mão: avaliar quando o modelo crescer (KAN-41).
- A PoC usa uma tabela `jobs` simplificada; a RLS real das tabelas da seção 7 é o KAN-41.
