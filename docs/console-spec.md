# Console web — especificação para funcionar de ponta a ponta

> Arquitetura: container único com scan local (D-26).
> Status: **aprovada** (decisões de 2026-12-08 na seção 11). Épico: KAN-16 (E13 Console da instância self-hosted).
> Tickets cobertos: KAN-75, KAN-76, KAN-77, KAN-78, KAN-71, KAN-72, KAN-73.
> Depende de: KAN-103 (modo self-hosted), KAN-95 (fluxo de Review no worker) para jobs executarem de verdade.

## 1. Objetivo

Transformar o `apps/console` de protótipo com dados fictícios em um console usável da instância
self-hosted: entrar com usuário e senha, ver os projetos do diretório montado, configurar e disparar um Review,
acompanhar o job ao vivo, ler findings e relatório, cancelar ou retomar.

## 2. Estado atual (levantado em 2026-12-08)

**Console (`apps/console`)**
- Build, tipos e 49 testes passam. Componentes do design system (`window.HiveUI`) funcionam.
- Nenhuma chamada de rede: todas as telas leem `src/mock/*`.
- Navegação por estado do React (`useState`): sem URL, recarregar volta à tela inicial, botão voltar não funciona.
- Sem login. Gates (`ApprovalGate`) sem `onApprove`/`onReject` ligados. Repositórios sem conectar/desconectar.
  Execução do job sem cancelar/retomar.
- Menu mostra chaves de ticket ("Execução do Job (KAN-66)"), mistura português e inglês, expõe
  "Design System" e "Credits".

**API (`src/app`)**
- Só três rotas HTTP: `GET /health`, `POST /v1/jobs/validate` (só valida), `POST /webhooks/github`.
- A lógica de domínio já existe como funções, sem rota:
  - sessão: `createOperatorSession`, `validateOperatorSession`, `revokeOperatorSession` (`src/app/auth/session.repository.ts`);
    cookie e CSRF em `src/app/auth/session.ts` (`hive_session`, `hive_csrf`, cabeçalho `x-hive-csrf`);
  - controle de job: `cancelJob`, `resumeJob` (`src/app/jobs/control.ts`);
  - findings: `setFindingStatus`, `saveFindings` (`src/app/findings/findings.repository.ts`);
  - relatório: `loadReport` + `toSarif` (`src/app/report/`);
  - transcrição: `listTranscriptEvents` + cursor (`src/app/transcript/`);
  - trilha: `auditTrail`, `verifyAudit` (`src/app/audit/audit.repository.ts`);
  - fila: `tenantQueueCounts` (`src/app/jobs/queue-panel.ts`).
- **Não existe**: verificação de credencial (a sessão é criada sem checar senha), criação de job,
  listagem de jobs, listagem de projetos por API, eventos de job por SSE.
- Tabela `users` exige `github_id not null`; não há coluna de senha.

## 3. Escopo

**Dentro:** autenticação local, API web v1 (seção 6), console ligado à API com rotas por URL,
estados de carregando/erro/vazio, ações de job, findings, relatório, trilha.

**Fora:** créditos, compra, cobrança, multi-organização (arquivados ou tratados no KAN-103);
gate 3 do Fix e status da PR ficam na fase F (seção 9), depois do KAN-100.

## 4. Autenticação local (modelo Grafana)

Comportamento copiado do Grafana (`GF_SECURITY_ADMIN_USER`/`GF_SECURITY_ADMIN_PASSWORD`).
Login só por usuário e senha locais; não há login pelo GitHub.

### 4.1 Usuário administrador inicial

| Variável | Padrão | Efeito |
|---|---|---|
| `HIVE_ADMIN_USER` | `admin` | login do administrador criado na primeira inicialização |
| `HIVE_ADMIN_PASSWORD` | `admin` | senha inicial do administrador |
| `HIVE_ADMIN_PASSWORD__FILE` | — | alternativa: caminho de arquivo com a senha (Docker/Podman secrets); tem precedência |

- As variáveis só valem **na primeira inicialização** (quando não existe nenhum usuário). Depois disso,
  mudar a variável não altera a senha — igual ao Grafana.
- Se a senha efetiva for a padrão (`admin`) **ou** vier de variável de ambiente, o usuário nasce com
  `must_change_password = true`.
- Igual ao Grafana, a troca é **sugerida, não obrigatória**: depois do login, se
  `must_change_password = true`, o console abre `/change-password` com as ações "Change password" e
  "Skip". Pular mantém a senha e o aviso volta no próximo login. A API não bloqueia rotas por isso;
  `GET /api/v1/me` devolve `mustChangePassword` para o console decidir o que mostrar.
- Enquanto a senha padrão `admin` estiver em uso, o console mostra um banner persistente
  ("The admin account still uses the default password") para todos os administradores.
- Ao subir com a senha padrão, a API registra um aviso no log: `admin user still uses the default password`.

### 4.2 Senha e sessão

- Hash: `Bun.password.hash` com **argon2id** (já embutido no runtime, sem dependência nova).
- Política mínima: 12 caracteres; recusar senha igual ao login e a `admin`.
- Login: `POST /auth/login` com `{ "username", "password" }` → cookie `hive_session`
  (HttpOnly, SameSite=Strict, `Secure` quando servido em HTTPS) + cookie `hive_csrf` legível pelo JS.
  Não existe rota de login pelo GitHub; `users.github_id` fica sem uso pela autenticação.
  Reaproveita `createOperatorSession` e `buildSessionCookie`/`buildCsrfCookie`.
- Toda rota que altera estado exige o cabeçalho `x-hive-csrf` igual ao cookie (`csrfTokensMatch`).
- Limite de tentativas: 5 falhas por usuário+IP em 15 minutos → `429` por 15 minutos. Falha de login
  responde sempre `401 invalid_credentials`, sem dizer se o usuário existe.
- Login, logout, falha de login e troca de senha entram na trilha (`appendAudit`).

### 4.3 Usuários adicionais

- O administrador cria usuários pelo console (`/settings/users`) com senha temporária e
  `must_change_password = true`. Papéis: `admin` (gerencia usuários e configurações) e `member`
  (usa o console). Todos veem os mesmos projetos (instância de um único dono, KAN-103).

### 4.4 Recuperação

- Comando de linha, equivalente ao `grafana cli admin reset-admin-password`:
  `bun run admin:reset-password -- --user admin` lê a nova senha da entrada padrão (sem eco) ou de
  `--password-file`, grava o hash, marca `must_change_password = true` e revoga todas as sessões do usuário.
- Nunca aceitar a senha como argumento de linha de comando (fica no histórico do shell e no `ps`).

### 4.5 Banco

Migração nova (`0013_local_auth`, com `down`):
- `users.github_id` passa a aceitar nulo (não é usado para login); nova coluna `users.password_hash text`,
  `users.role text not null default 'member' check (role in ('admin','member'))`,
  `users.must_change_password boolean not null default false`, `users.disabled_at timestamptz`.
- Restrição: todo usuário ativo precisa ter `password_hash`.
- Tabela `login_attempts` (usuário, IP, horário) para o limite de tentativas, com limpeza periódica.

## 5. Arquitetura do console

- **Mesma origem:** em produção a API serve o build estático do console (`apps/console/dist`) em `/`,
  e a API em `/api/v1` e `/auth`. Assim o cookie é `SameSite=Strict` e não há CORS.
- **Desenvolvimento:** `vite.config.ts` ganha `server.proxy` para `/api` e `/auth` → `http://127.0.0.1:3000`.
- **Rotas por URL** com `react-router` (modo data router, `createBrowserRouter`); a API devolve o
  `index.html` para qualquer rota desconhecida fora de `/api` e `/auth`, para o recarregamento funcionar:

| URL | Tela | Origem |
|---|---|---|
| `/login` | Login | nova |
| `/change-password` | Troca de senha (sugerida no primeiro login, com "Skip") | nova |
| `/projects` | Projetos do diretório montado | `RepositoriesScreen` (adaptada) |
| `/projects/:name/review` | Configurar Review (escopo, gates 1 e 2) | `ScanSetupScreen` |
| `/jobs` | Histórico de jobs | `JobHistoryScreen` |
| `/jobs/:id` | Execução ao vivo | `JobExecutionScreen` |
| `/jobs/:id/findings` | Findings com filtros | `FindingsScreen` |
| `/jobs/:id/report` | Relatório | `ReportScreen` |
| `/jobs/:id/audit` | Trilha do job (KAN-71) | nova |
| `/settings/users` | Usuários (só admin) | nova |

- **Cliente HTTP** (`src/api/client.ts`): `fetch` com `credentials: "same-origin"`, cabeçalho
  `x-hive-csrf` lido do cookie nas mutações, erro padronizado (seção 6.1). `401` → `/login`.
- **Estados de tela:** toda tela com dados mostra carregando, erro (com ação de tentar de novo) e vazio.
- **Mocks** saem das telas; ficam só nos testes.
- **Menu:** remover chaves de ticket dos rótulos, remover "Credits"; "Design System" só em
  desenvolvimento (`import.meta.env.DEV`).
- **Idioma:** toda a interface em **inglês**. Os textos em português que existem hoje (ex.:
  `STEP_STATUS_LABEL_PT` e `CANONICAL_STEP_LABELS` em `src/types/job-execution.ts`, "Repositório:",
  "Transmissão ao vivo" em `JobExecutionScreen`) passam para inglês. Textos ficam num único módulo
  (`src/i18n/en.ts`) para permitir tradução depois, sem biblioteca de i18n por enquanto.

## 6. API web v1

Adaptada da §8.4 da especificação técnica, sem as rotas de crédito e pagamento.
Todas exigem sessão, exceto `POST /auth/login`. Toda consulta roda em `TenantTx` com o tenant da instância.
Nenhuma rota aceita texto livre que chegue ao agente (RF-CON-06): só campos enumerados.

| Método e rota | Função | Reaproveita | Fase |
|---|---|---|---|
| `POST /auth/login`, `POST /auth/logout` | Entrar e sair | `createOperatorSession`, `revokeOperatorSession` | A |
| `GET /api/v1/me`, `POST /api/v1/me/password` | Usuário atual e troca de senha | novo | A |
| `GET/POST /api/v1/users`, `PATCH /api/v1/users/:id` | Gestão de usuários (admin) | novo | A |
| `GET /api/v1/projects` | Projetos (subdiretórios de `HIVE_PROJECTS_DIR`), com status e última varredura | novo; fonte local do KAN-111 | C |
| `POST /api/v1/projects/:name/jobs` | Cria job em `draft` (modo, commit, preset de escopo, diretórios) | novo; máquina de estados em `src/app/jobs/state.ts` | C |
| `POST /api/v1/jobs/:id/confirm-scope` | Gate 1 | `state.ts` | C |
| `POST /api/v1/jobs/:id/confirm-run` | Gate 2: valida teto de tokens e enfileira | `state.ts`; teto do KAN-93 | C |
| `GET /api/v1/jobs?cursor=&limit=` | Histórico paginado | novo | C |
| `GET /api/v1/jobs/:id` | Estado, etapas e metadados | novo | D |
| `GET /api/v1/jobs/:id/events` (SSE) | Progresso ao vivo | `job_events` + `listTranscriptEvents` | D |
| `POST /api/v1/jobs/:id/cancel`, `/resume` | Controle | `cancelJob`, `resumeJob` | D |
| `GET /api/v1/jobs/:id/findings?severity=&source=&file=` | Findings, evidência já mascarada | `findings` | E |
| `POST /api/v1/findings/:id/dismiss` | Dispensa com `reason_code` de lista fechada | `setFindingStatus` | E |
| `GET /api/v1/jobs/:id/report?format=json\|sarif` | Relatório | `loadReport`, `toSarif` | E |
| `GET /api/v1/jobs/:id/audit` | Trilha do job, com verificação da cadeia | `auditTrail`, `verifyAudit` | E |
| `POST /api/v1/jobs/:id/approvals` | Gate 3 do Fix | depende de KAN-100 | F |
| `GET /api/v1/jobs/:id/patch` | Patch (diff) do Fix para baixar, quando o GitHub está desligado | depende de KAN-100 | F |

### 6.1 Formato de erro

`{ "error": { "code": "invalid_transition", "message": "…" } }` com status HTTP coerente
(400 validação, 401 sem sessão, 403 sem permissão, 404, 409 transição
inválida ou job já finalizado, 429 limite). `JobNotFound` → 404, `JobFinished`/`InvalidTransition` → 409.

### 6.2 Eventos (SSE)

`GET /api/v1/jobs/:id/events` envia `job.state`, `job.progress` (código), `job.findings_count`,
`job.gate_required`, `job.finished` e `transcript` (já filtrado e mascarado, RN-33/RN-34).
O `id` de cada evento é o `seq` gravado; o navegador reconecta com `Last-Event-ID` sem perder evento.
Tudo sai do banco, nunca de memória do processo.

### 6.3 Integração opcional com GitHub (KAN-76)

- A fonte padrão de código são os **projetos** do diretório montado só leitura (`HIVE_PROJECTS_DIR`,
  padrão `./projects:/projects:ro`); cada subdiretório é um projeto (D-26, KAN-111). O console não
  depende do GitHub para listar projetos nem para rodar Review.
- O GitHub fica **desligado por padrão** (`HIVE_GITHUB_ENABLED=false`). Ligado, serve só para o Fix
  abrir PR depois do gate 3 (fase F); não é usado para login (seção 11) nem como fonte padrão de projetos.
- Desligado, o Fix entrega um patch (diff) para baixar em `GET /api/v1/jobs/:id/patch`.

## 7. Segurança

- Sessão por cookie HttpOnly + CSRF por double submit (já implementados em `session.ts`).
- Cabeçalhos: `Content-Security-Policy` restrita à mesma origem (o `bundle.js` do design system é
  servido localmente), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`,
  `frame-ancestors 'none'`.
- Evidência nunca sai sem máscara: a API devolve o que já está mascarado no banco; o console continua
  aplicando `sanitizeText` como segunda barreira.
- Senha nunca em log, em trilha ou em resposta. Hash argon2id.
- Toda mutação grava em `audit_events` com o usuário como autor.

## 8. Desenvolvimento sem worker

Enquanto o KAN-95 não liga o worker, um job criado pelo console fica em `queued`. Para desenvolver
as telas com dados reais do banco:
- `bun run dev:seed` cria tenant, usuário admin, um projeto e jobs de exemplo em vários estados
  (com findings, eventos e trilha), gravados pelas mesmas funções de domínio usadas em produção.
- Recusa rodar se `DATABASE_URL` não contiver `dev` ou `test` no nome do banco.

## 9. Entregas (um PR por fase)

| Fase | Entrega | Aceite |
|---|---|---|
| A | Migração `0013_local_auth`, admin inicial por variável, login/logout/me/troca de senha, usuários, `admin:reset-password`, limite de tentativas | testes de API com `TEST_DATABASE_URL` cobrindo: primeira inicialização, variável ignorada depois, `mustChangePassword` no `/me`, 429, CSRF ausente → 403 |
| B | Console: `react-router`, cliente HTTP, telas de login e troca de senha (com "Skip"), banner de senha padrão, guarda de rota, menu limpo, interface em inglês, proxy do Vite, API servindo o build | login real no console; recarregar mantém a tela; voltar funciona; nenhum texto em português na interface |
| C | Projetos, criação de job e gates 1 e 2, histórico paginado, `dev:seed` | Review criado pelo console chega a `queued` no banco com escopo enumerado |
| D | Execução ao vivo por SSE, cancelar e retomar | reconexão com `Last-Event-ID` sem perda; cancelar move para `canceled` e grava trilha |
| E | Findings com filtros e dispensa, relatório JSON/SARIF, trilha do job | relatório baixado bate com `loadReport`; cadeia da trilha verificada |
| F | Gate 3 do Fix (KAN-72). Sem GitHub, o resultado é um patch para baixar (`GET /api/v1/jobs/:id/patch`); com GitHub ligado, PR e status da PR (KAN-73, seção 6.3) | depende do KAN-100 |

Cada PR roda `bun run lint`, `bun test tests`, e `cd apps/console && bun test tests && bun run build`.

## 10. Testes

- API: testes de integração por rota com banco real (`TEST_DATABASE_URL`), incluindo RLS
  (usuário de outro tenant não lê nada) e falha fechada.
- Console: testes do cliente HTTP e das telas com `fetch` simulado; os mocks atuais viram fixtures.
- Ponta a ponta: um smoke com navegador (login → projetos → job → findings) no CI. Localmente
  exige as bibliotecas do Chromium (`libnss3`, `libnspr4`).

## 11. Decisões (2026-12-08)

1. **Troca da senha padrão:** opcional, como no Grafana (seção 4.1), com banner enquanto a senha
   padrão estiver em uso.
2. **Roteador:** `react-router`.
3. **Idioma da interface:** inglês.
4. **Login pelo GitHub:** fora do escopo. Só usuário e senha locais.
