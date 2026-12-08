# HIVE CLI — Especificação

> Status: **proposta** (aguardando aprovação). Escopo da v1 é a varredura
> determinística local; a revisão por IA e o envio para a nuvem ficam para v2.

## Guia de uso rápido

```bash
# 1. Verifique o ambiente (binários, versões fixadas, bases offline)
hive doctor

# 2. Rode a varredura completa num repositório
hive audit .

# 3. Varra só um scanner e grave JSON para CI
hive audit . --scanner gitleaks --format json --output findings.json
```

| Formato | Uso |
|---|---|
| `pretty` (padrão) | humano, com cor e barra de progresso |
| `table` | humano, sem ANSI |
| `json` | script/CI (contrato `hive-cli/1`) |
| `sarif` | ferramentas de CI (SARIF 2.1.0) |
| `markdown` | colar num PR/issue |

**Exit codes:** `0` sem achados, `1` achados ≥ `--fail-on`, `2` erro de
execução. Falha fechada: scanner com erro nunca vira "sem achados".

**Pré-requisitos:** binários fixados — gitleaks `8.30.1`, semgrep `1.183.0`,
trivy `0.72.0`, osv-scanner `2.7.0` — mais as bases offline do trivy e do
osv-scanner. O `hive doctor` aponta o que falta e o comando de instalação de
cada um.

## 1. Objetivo

Dar à HIVE uma **linha de comando** para rodar a auditoria de um repositório
direto do terminal, sem depender do console web. O CLI é a porta de entrada do
desenvolvedor: digita um comando, vê a varredura acontecer com progresso e
cores, e recebe um relatório legível (ou uma saída estruturada para CI).

## 2. Posicionamento

O CLI **reutiliza** o que já existe no repositório e não duplica lógica:

| Peça | Onde já vive | Papel no CLI |
|---|---|---|
| Scanners determinísticos | `src/scanners/{gitleaks,semgrep,trivy,osv}.ts` | `runGitleaks`, `runSemgrep`, `runTrivy`, `runOsv` |
| Normalização / dedupe / severidade | `src/normalizer/normalize.ts` | transforma achados de cada scanner em `Finding` (seção 9.3) |
| Relatório SARIF e executivo | `src/app/report/sarif.ts` (`toSarif`, `buildReport`) | saída `--format sarif` e resumo |
| Mascaramento de segredo | `src/scanners/mask.ts` | já garantido nos scanners |

O CLI é **só a casca**: parse de argumentos, orquestração, progresso, cores e
render. Toda a lógica de segurança continua vindo dos módulos existentes.

## 3. Escopo da v1

### 3.1 Incluído

- Comando `hive audit <path>` que roda os quatro scanners e normaliza os achados.
- Seleção de scanners por flag (para quem não tem Trivy/OSV instalados).
- Saídas: `pretty` (padrão no terminal), `table`, `json`, `sarif`, `markdown`.
- Comando `hive doctor` que verifica binários, versões fixadas e caches.
- Comando `hive version`.
- Detecção de TTY: cor e progresso ligam só em terminal interativo; em pipe/CI
  a saída vira texto simples e estruturado.
- Exit code estável e documentado (para CI).

### 3.2 Fora da v1 (roadmap v2+)

- Revisão por IA (depende do Pi + sandbox + proxy de inferência, ainda não
  integrados ponta a ponta — KAN-95).
- Correção automática e abertura de PR.
- Autenticação/upload para a API (cloud), login, conta.
- Verificação de dependências via base remota (Trivy/OSV já são offline).

## 4. Binário e comandos

Nome do binário: **`hive`** (curto, brandável). Subcomandos:

```
hive audit <path>      roda a varredura e imprime o relatório
hive doctor            verifica pré-requisitos (binários, versões, caches)
hive version           imprime a versão do CLI
```

> **Decisão em aberto (1):** confirmar `hive` vs `hive-audit`. `hive` é melhor
> para branding, mas colide com o nome do projeto; `hive-audit` é mais explícito
> e evita conflito se publicarmos no npm/brew.

## 5. Flags

### 5.1 Do `hive audit`

| Flag | Tipo | Descrição |
|---|---|---|
| `--scanner <nome>` | repetível | Filtra scanners: `gitleaks`, `semgrep`, `trivy`, `osv`. Padrão: todos. |
| `--format <fmt>` | enum | `pretty` (padrão), `table`, `json`, `sarif`, `markdown` |
| `--output <arq>` | path | Escreve a saída no arquivo em vez de stdout |
| `--fail-on <sev>` | enum | Falha se houver finding ≥ severidade: `critical`, `high`, `medium`, `low`, `info`, `never` (padrão: `never`) |
| `--config <arq>` | path | Arquivo de configuração (ver §8) |
| `--jobs <n>` | int | Scanners em paralelo (padrão: 1; respeitar limite de CPU/ram) |
| `--quiet` | — | Só imprime achados/erros; suprime progresso e resumo |

### 5.2 Globais (valem para todos os comandos)

| Flag | Descrição |
|---|---|
| `--no-color` | Desliga cores mesmo em TTY |
| `--verbose` | Log de depuração (comando exato de cada scanner, sem segredos) |
| `--help` / `-h` | Ajuda |

## 6. Experiência de uso (o "bonito")

### 6.1 Paleta de cores

Severidade é a cor principal — o olho acha o que importa:

| Severidade | Cor |
|---|---|
| `critical` | vermelho **negrito** |
| `high` | vermelho |
| `medium` | amarelo |
| `low` | azul |
| `info` | cinza (dim) |

Cores funcionais:

| Uso | Cor |
|---|---|
| Sucesso ("done", 0 achados) | verde |
| Erro (falha de scanner, binário ausente) | vermelho negrito |
| Cabeçalho / marca HIVE | ciano (ou magenta) |
| Caminhos de arquivo | ciano |
| Tempo decorrido / metadados | cinza (dim) |

### 6.2 Banner

Toda execução abre com um cabeçalho compacto — nome HIVE, versão, alvo e hora:

```
  ██╗  ██╗██╗██╗   ██╗███████╗
  ██║  ██║██║██║   ██║██╔════╝
  ███████║██║██║   ██║█████╗
  ██╔══██║██║╚██╗ ██╔╝██╔══╝
  ██║  ██║██║ ╚████╔╝ ███████╗
  ╚═╝  ╚═╝╚═╝  ╚═══╝ ╚══════╝

  hive audit ./meu-repo — 4 scanners · 2026-12-08 14:32 UTC
```

O banner sai só em `pretty` com TTY; em `--quiet`, `--no-color` ou pipe, vira
uma linha só: `hive 0.1.0 — ./meu-repo`.

### 6.3 Progresso

Modelo em **duas camadas**:

1. **Barra global** — uma barra com os passos da execução
   (`check → gitleaks → semgrep → trivy → osv → normalize → report`), avançando
   conforme cada passo conclui.
2. **Spinner por scanner** — enquanto um scanner roda, um spinner mostra o nome,
   o tempo decorrido e a contagem parcial de achados:

```
  ✔ gitleaks         8.30.1   3 achados   (1.2s)
  ⠧ semgrep          1.183.0  …           (2.1s)
  ⠋ trivy            0.72.0   …           (4.0s)
  ⠋ osv-scanner      2.7.0    …           (1.8s)
  ✖ gitleaks         falhou: binário não é a versão fixada
```

Checkmarks (✔) e cruzes (✖) aparecem quando o passo termina; o spinner (⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏) fica só no passo ativo.

### 6.4 Tabela de achados

Ao final, os achados vêm numa tabela alinhada, com badge de severidade colorido:

```
  ╭────┬──────────────────────────────┬────────────────────────────┬──────────╮
  │ SEV│ ARQUIVO:LINHA                │ REGRA                      │ ORIGEM   │
  ├────┼──────────────────────────────┼────────────────────────────┼──────────┤
  │ HGH│ src/config.py:12             │ aws-access-token           │ gitleaks │
  │ MED│ apps/web/src/api.ts:87       │ hive.lang-js.unsafe-eval   │ semgrep  │
  │ LOW│ go.mod (github.com/x/y@1.2)  │ CVE-2024-1234              │ osv      │
  ╰────┴──────────────────────────────┴────────────────────────────┴──────────╯
```

Evidências nunca aparecem em claro (RN-33) — a coluna de regra já é suficiente
na tabela; o detalhe completo fica em `--format json`.

### 6.5 Resumo final

Bloco de contagem por severidade com badges coloridos + contagem de duplicatas
removidas + tempo total:

```
  Resumo — 12 achados em 4 scanners (3.9s)
    critical  1      high  2      medium  4      low  3      info  2
    duplicatas removidas: 1 (trivy+osv)
```

### 6.6 Comportamento sem TTY (CI-friendly)

- `--format json`/`sarif` já é a saída de CI; cor/spinner são desligados.
- Quando stdout não é terminal (pipe), `pretty` vira `table` simples sem ANSI.
- Exit code é a única "cor" que o CI lê (ver §9).

## 7. Formatos de saída

| Formato | Uso | Observação |
|---|---|---|
| `pretty` | humano, TTY | banner + progresso + tabela + resumo, com cor |
| `table` | humano, sem TTY | tabela simples, sem ANSI |
| `json` | script/CI | achados normalizados (`Finding[]`) + metadados, estável |
| `sarif` | CI/ferramentas | reusa `toSarif` (`src/app/report/sarif.ts`) |
| `markdown` | PR/issue | tabela e resumo em Markdown para colar num PR |

O `json` é o contrato estável: array de `Finding` (seção 9.3) + bloco
`{ scanner, version, duration_ms, duplicates, ... }`.

## 8. Configuração

Arquivo opcional (`~/.config/hive/config.toml` ou `hive.toml` no repo) para não
repetir flags:

```toml
[scanners]
gitleaks = "/usr/local/bin/gitleaks"   # se não estiver no PATH
semgrep  = "/usr/local/bin/semgrep"

[trivy]
cache_dir = "/var/lib/hive/trivy-db"   # base offline montada read-only

[osv]
cache_home = "/var/lib/hive/osv-cache"

[output]
format = "pretty"
fail_on = "high"
```

Nenhum segredo vive nesse arquivo. Caminhos de binário e cache apenas.

## 9. Exit codes

| Código | Significado |
|---|---|
| `0` | Concluído sem achados (ou abaixo de `--fail-on`) |
| `1` | Concluído com achados que atingem `--fail-on` |
| `2` | Erro de execução (binário ausente, versão errada, timeout, relatório inválido) |

> Scanner com erro **nunca** vira "sem achados" (falha fechada): o comando sai
> com `2` e aponta qual scanner falhou.

## 10. Tratamento de erro (falha fechada)

- Binário ausente → mensagem clara com o comando de instalação sugerido.
- Versão diferente da fixada (`GITLEAKS_VERSION`, `SEMGREP_VERSION`, etc.) → erro.
- Relatório não mascarado / caminho fora do escopo → erro (já garantido pelos
  normalizadores existentes).
- Timeout de scanner → erro com o scanner e o tempo limite.
- `hive doctor` resume tudo isso num relatório único, para o dev saber o que
  instalar de uma vez.

## 11. Arquitetura do código novo

```
src/cli/
├── main.ts          # entrypoint (bin "hive"); roteia para os comandos
├── commands/
│   ├── audit.ts     # orquestra scanners → normalizer → render
│   └── doctor.ts    # checa pré-requisitos
├── render/
│   ├── pretty.ts    # banner, tabela, resumo, cores
│   ├── json.ts      # contrato estável
│   ├── sarif.ts     # delega em src/app/report/sarif.ts
│   └── markdown.ts  # tabela em Markdown
├── progress.ts      # barra global + spinner por scanner (TTY-aware)
├── config.ts        # leitura do arquivo de config (§8)
└── doctor.ts        # detecção de binários e versões
```

O `package.json` ganha um bin: `"bin": { "hive": "./src/cli/main.ts" }` (Bun
executa TS direto; empacotamos para distribuição quando a v1 fechar).

### Stack de UI (proposta)

- **parse de args:** [`commander`](https://github.com/tj/commander.js) — maduro,
  ajuda e erros de graça.
- **cores:** [`picocolors`](https://github.com/alexeyraspopov/picocolors) —
  zero dependências, ~1KB (alternativa: `chalk`, mais pesado).
- **spinner:** [`ora`](https://github.com/sindresorhus/ora).
- **barra de progresso:** [`cli-progress`](https://github.com/npkgz/cli-progress).
- **caixas/bordas:** [`boxen`](https://github.com/sindresorhus/boxen).

> **Decisão em aberto (2):** esse combo é leve e resolve o "bonito". Se quisermos
> um TUI de verdade (tabela re-renderizada, atalhos), a alternativa é
> [`ink`](https://github.com/vadimdemedes/ink) (React) via
> [`pastel`](https://github.com/vadimdemedes/pastel) — mais bonito, porém uma
> dependência bem maior. Proposta: começar com o combo leve.

## 12. Fluxo de execução do `hive audit`

1. Parse de args + config.
2. Detecta TTY → decide cor/progresso.
3. Valida o alvo (diretório existe, é legível).
4. (paralelo opcional) roda cada scanner selecionado com spinner; coleta
   `GitleaksFinding[]`, `SemgrepFinding[]`, `TrivyFinding[]`, `OsvFinding[]`.
5. `normalize({ ... })` → `Finding[]` + `duplicates`.
6. Render no formato pedido.
7. Sai com o exit code do §9.

## 13. Critérios de aceite (para a implementação da v1)

1. `hive audit ./repo` roda os 4 scanners e imprime a tabela + resumo com cor.
2. `--scanner gitleaks --scanner semgrep` roda só os escolhidos.
3. `--format json` imprime `Finding[]` válido e estável (sem ANSI, sem progresso).
4. `--format sarif` produz SARIF 2.1.0 via `toSarif`.
5. `hive doctor` lista binários, versão esperada × encontrada e caches, com
   ok/falha colorido.
6. Binário ausente ou versão errada → exit code `2` com mensagem acionável.
7. Em pipe (não-TTY), nenhum código ANSI é emitido.
8. `--fail-on high` devolve `1` quando há achado high/critical e `0` caso contrário.
9. Segredo não aparece em nenhuma saída (regressão de `mask.ts`).
10. Testes unitários para o render (cores/tabela) e para a orquestração
    (scanners fake), sem depender dos binários reais.

## 14. Decisões em aberto

1. **Nome do binário:** `hive` vs `hive-audit` (§4).
2. **Stack de UI:** combo leve (`commander`+`picocolors`+`ora`+`cli-progress`)
   vs `ink`/`pastel` (§11).
3. **Idioma da interface:** PT-BR, EN ou `$LANG`? Proposta: mensagens em EN
   (padrão de ferramenta CLI publicada), com o banner neutro. O repo já manda
   identificadores/mensagens em inglês.
4. **Paralelismo padrão:** `--jobs 1` por segurança/simplicidade, ou auto por
   CPU? Proposta: 1 na v1.
5. **Ticket Jira:** vincular a um KAN-* quando houver.

## 15. Exemplos

```bash
hive doctor
hive audit .                          # tudo, saída bonita
hive audit . --scanner gitleaks       # só segredos
hive audit . --format json --output findings.json
hive audit . --format sarif | tee report.sarif
hive audit . --fail-on high --quiet   # CI: só exit code importa
```
