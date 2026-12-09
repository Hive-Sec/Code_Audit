# ERD físico — HIVE Code Audit

> Este ERD descreve o **esquema PostgreSQL implementado nas migrações** `db/migrations/0001_*` a `0012_*`. Não é uma proposta conceitual nem uma confirmação de que exista uma base de produção instalada. A UML de domínio pode conter entidades planejadas que ainda não têm tabela.
>
> Fonte de verdade: arquivos `*.up.sql`; `src/app/database/database.ts` contém os tipos Kysely usados pela aplicação. O diagrama completo, exportável como Mermaid, está em [`ERD.mmd`](ERD.mmd).

## 1. Diagrama de relacionamento

```mermaid
erDiagram
    TENANTS ||--o{ REPOSITORIES : owns
    TENANTS ||--o{ JOBS : scopes
    TENANTS ||--o{ FINDINGS : scopes
    TENANTS ||--o{ CREDIT_LEDGER : owns
    TENANTS ||--o{ JOB_EVENTS : scopes
    TENANTS ||--o{ AUDIT_EVENTS : owns
    TENANTS ||--o{ USAGE_METER : scopes
    TENANTS ||--o{ JOB_TRANSCRIPT_EVENTS : scopes
    TENANTS ||--o{ BREAK_GLASS_REQUESTS : requests
    REPOSITORIES ||--o{ JOBS : audited_in
    REPOSITORIES ||--o{ FINDINGS : locates
    JOBS ||--o{ FINDINGS : produces
    JOBS ||--o{ JOB_EVENTS : emits
    JOBS ||--o{ JOB_TRANSCRIPT_EVENTS : records
    JOBS ||--o{ USAGE_METER : measures
    JOBS o|--o{ CREDIT_LEDGER : charges
    JOBS o|--o{ AUDIT_EVENTS : targets
    JOBS o|--o{ FINDINGS : first_seen_job
    USERS o|--o{ JOBS : created_by
    BREAK_GLASS_REQUESTS ||--o{ BREAK_GLASS_APPROVALS : has
```

## 2. Relacionamentos físicos

| Origem → destino | Cardinalidade | Implementação |
|---|---:|---|
| `tenants` → `repositories` | 1:N | `repositories.tenant_id → tenants.id`; `UNIQUE (tenant_id, github_id)` |
| `tenants` → `jobs` | 1:N | `jobs.tenant_id → tenants.id` |
| `repositories` → `jobs` | 1:N | `jobs.repository_id → repositories.id` |
| `tenants` → `findings` | 1:N | `findings.tenant_id → tenants.id` |
| `jobs` → `findings` | 1:N | `findings.job_id → jobs.id` |
| `repositories` → `findings` | 1:N | `findings.repository_id → repositories.id` |
| `jobs` → `findings.first_seen_job` | 1:N opcional | `findings.first_seen_job → jobs.id`; rastreia primeira ocorrência quando preenchido |
| `users` → `jobs` | 1:N opcional | `jobs.created_by → users.id`; `created_by` pode ser `NULL` |
| `tenants/jobs` → `credit_ledger` | 1:N / N:1 opcional | `tenant_id` obrigatório; `job_id → jobs.id` opcional para lançamento global, ajuste ou recarga |
| `tenants/jobs` → `job_events` | 1:N | `tenant_id → tenants.id`, `job_id → jobs.id`; PK `(job_id, seq)` |
| `tenants/jobs` → `audit_events` | 1:N | `tenant_id → tenants.id`, `job_id → jobs.id` opcional; PK `(tenant_id, seq)` |
| `tenants/jobs` → `usage_meter` | 1:N | ambas as FKs são obrigatórias |
| `tenants/jobs` → `job_transcript_events` | 1:N | ambas as FKs são obrigatórias; PK `(job_id, seq)` |
| `tenants` → `break_glass_requests` | 1:N | pedido de acesso excepcional com prazo e solicitante |
| `break_glass_requests` → `break_glass_approvals` | 1:N | PK `(request_id, approver_id)`; cada aprovador aparece no máximo uma vez por pedido |

As FKs garantem existência dos registros referenciados, mas **não usam chaves compostas para garantir que `tenant_id` coincida entre linhas relacionadas**. A coerência entre tenant, job e repositório depende da lógica da aplicação e do uso correto de `TenantTx`/RLS.

`users` é identidade global, sem `tenant_id` e sem tabela de associação usuário–tenant. `operator_sessions.operator_id`, `break_glass_requests.requested_by`, `break_glass_approvals.approver_id`, `credit_ledger.created_by` e os campos de ator/operador são UUID/texto sem FK para `users` no esquema atual.

## 3. Dicionário de dados

### 3.1 `tenants`

Organização/limite de isolamento dos dados do cliente.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não | PK; valor fornecido pela aplicação |
| `name` | `text` | não | Nome do tenant |
| `status` | `text` | não; `'active'` | CHECK: `active`, `suspended`, `closed` |
| `key_ref` | `text` | sim | Referência de chave do tenant; não é a chave em claro |
| `quotas` | `jsonb` | não; `{}` | Cotas/limites por tenant, estrutura flexível |
| `created_at` | `timestamptz` | não; `now()` | Criação |

Não tem RLS por não possuir `tenant_id`: a própria linha é o tenant. Não há tabela de membros/roles neste esquema.

### 3.2 `users`

Identidade GitHub global usada pelo produto/operadores. Não está modelada como associação a tenant.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não | PK |
| `github_id` | `bigint` | sim | `UNIQUE`; nulo para usuário local (0013) |
| `login` | `text` | não | Login do GitHub ou nome do usuário local; único entre usuários com senha (índice parcial `users_local_login_key`) |
| `email` | `text` | sim | E-mail |
| `totp_enabled` | `boolean` | não; `false` | Indicador de TOTP |
| `created_at` | `timestamptz` | não; `now()` | Criação |
| `password_hash` | `text` | sim | Hash argon2id da senha local (0013) |
| `role` | `text` | não; `'member'` | CHECK: `admin`, `member` (0013) |
| `must_change_password` | `boolean` | não; `false` | Troca de senha sugerida no próximo login (0013) |
| `disabled_at` | `timestamptz` | sim | Usuário desativado (0013) |

Constraint `users_credential_check`: `password_hash IS NOT NULL OR github_id IS NOT NULL`. Sem RLS. O papel é da instância (autenticação local, KAN-75); não há membership por tenant. As falhas de login ficam em `login_attempts` (`id bigserial`, `username`, `ip inet`, `created_at`; índice `(username, created_at)`), também sem RLS.

### 3.3 `repositories`

Repositório de um tenant: GitHub autorizado ou projeto local (subdiretório de `HIVE_PROJECTS_DIR`, 0014).

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não | PK |
| `tenant_id` | `uuid` | não | FK `tenants.id`; RLS forçada |
| `github_id` | `bigint` | sim | ID do repositório na API GitHub; nulo para projeto local (0014) |
| `source` | `text` | não; `'github'` | CHECK: `github`, `local` (0014) |
| `local_name` | `text` | sim | Nome do subdiretório do projeto local (0014) |
| `full_name` | `text` | não | `owner/repository` (local: o nome do projeto) |
| `visibility` | `text` | não | CHECK: `public`, `private`, `internal` |
| `default_branch` | `text` | não | Branch padrão |
| `size_kb` | `bigint` | sim | Tamanho conhecido do repositório |
| `band` | `text` | sim | Faixa de tamanho/custo |
| `created_at` | `timestamptz` | não; `now()` | Criação |

Constraints: `UNIQUE (tenant_id, github_id)`; `repositories_source_identity_check` (`github` exige `github_id`, `local` exige `local_name`); índice único parcial `(tenant_id, local_name) WHERE source = 'local'` (0014). Para projeto local, `jobs.commit_sha` é o HEAD do git ou `snapshot:<sha256 do manifesto da cópia>`, validado na camada de serviço. O esquema atual não registra a instalação/permissões da GitHub App numa tabela própria.

### 3.4 `jobs`

Unidade de trabalho de análise/correção; também é a linha central da fila e máquina de estados.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não | PK |
| `tenant_id` | `uuid` | não | FK `tenants.id`; RLS forçada |
| `repository_id` | `uuid` | não | FK `repositories.id` |
| `commit_sha` | `text` | não | Commit-alvo; a validação de SHA completo fica na aplicação/worker |
| `mode` | `text` | não | CHECK: `scan`, `fix` |
| `status` | `text` | não | CHECK: `draft`, `awaiting_confirm`, `queued`, `claimed`, `fetching`, `scanning`, `analyzing`, `awaiting_approval`, `publishing`, `completed`, `failed`, `canceled`, `expired` |
| `scope` | `jsonb` | não | Caminhos incluídos/excluídos e escopo confirmado |
| `band` | `text` | não | Faixa usada para admissão/custo |
| `attempt` | `integer` | não; `0` | Tentativas já iniciadas |
| `max_attempts` | `integer` | não | Teto de tentativas |
| `reserved_credits` | `bigint` | não | Reserva antes de execução |
| `charged_credits` | `bigint` | sim | Débito final |
| `claimed_by` | `text` | sim | Identificador do runtime dono do job |
| `heartbeat_at` | `timestamptz` | sim | Último heartbeat |
| `failure_code` | `text` | sim | Código fechado de falha esperado pela aplicação |
| `prompt_version` | `text` | sim | Versão do prompt |
| `catalog_version` | `text` | sim | Versão do catálogo de skills |
| `tool_versions` | `jsonb` | sim | Versões de scanners/bases |
| `model_ids` | `jsonb` | sim | Modelos usados |
| `created_by` | `uuid` | sim | FK `users.id` |
| `created_at` | `timestamptz` | não; `now()` | Criação/ordem da fila |
| `finished_at` | `timestamptz` | sim | Encerramento |
| `idempotency_key` | `text` | sim | `Idempotency-Key` da criação pela API, 1 a 64 caracteres (0015) |

Índice parcial: `jobs_queue_idx (created_at) WHERE status = 'queued'`. Índice único parcial `jobs_idempotency_key (tenant_id, created_by, idempotency_key) WHERE idempotency_key IS NOT NULL` e índice `jobs_tenant_created_idx (tenant_id, created_at DESC, id DESC)` para o histórico paginado (0015). A função `runtime_claim` usa esse status para reivindicar o job. Não há constraint SQL para a relação tenant–repository (não há FK composta).

### 3.5 `findings`

Finding normalizado produzido por scanner ou agente.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não | PK |
| `tenant_id` | `uuid` | não | FK `tenants.id`; RLS forçada |
| `job_id` | `uuid` | não | FK `jobs.id` |
| `repository_id` | `uuid` | não | FK `repositories.id` |
| `fingerprint` | `text` | não | Parte da chave de deduplicação |
| `source` | `text` | não | CHECK: `gitleaks`, `trivy`, `osv`, `semgrep`, `agent`, `injection` (Semgrep incluído em 0012) |
| `rule_id` | `text` | sim | ID da regra/scanner |
| `title` | `text` | não | Título |
| `severity` | `text` | não | Severidade normalizada pela aplicação; sem CHECK de valores na tabela |
| `cvss` | `numeric(3,1)` | sim | Sem constraint de faixa 0–10 no DDL atual |
| `file_path` | `text` | sim | Caminho relativo |
| `line_start`, `line_end` | `integer` | sim | Linhas da evidência |
| `evidence_enc` | `bytea` | sim | Evidência curta, mascarada na origem e cifrada antes de persistir |
| `impact` | `text` | sim | Impacto mascarado |
| `fix_text` | `text` | sim | Sugestão de correção mascarada |
| `confidence` | `text` | não | CHECK: `high`, `medium`, `low` |
| `status` | `text` | não; `'open'` | CHECK: `open`, `in_fix`, `pr_opened`, `fixed`, `false_positive`, `risk_accepted` |
| `dismiss_reason` | `text` | sim | Motivo de dispensa; comentário do DDL prevê lista fechada, mas não há CHECK correspondente nesta tabela |
| `first_seen_job` | `uuid` | sim | FK `jobs.id` |
| `cwe` | `text` | sim | CWE |
| `skill_id` | `text` | sim | Skill que produziu o finding |
| `skill_version` | `text` | sim | Versão da skill |
| `created_at` | `timestamptz` | não; `now()` | Criação |

Constraints/índices: `UNIQUE (tenant_id, job_id, fingerprint)`; índice parcial `(tenant_id, skill_id) WHERE skill_id IS NOT NULL`. RLS forçada.

### 3.6 `credit_ledger`

Razão append-only de concessões, reservas, débitos, liberações, reembolsos e ajustes.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `bigserial` | não | PK |
| `tenant_id` | `uuid` | não | FK `tenants.id`; RLS forçada |
| `job_id` | `uuid` | sim | FK `jobs.id` |
| `entry_type` | `text` | não | CHECK: `grant`, `topup`, `reserve`, `release`, `debit`, `refund`, `adjust` |
| `amount` | `bigint` | não | Quantidade assinada de créditos |
| `reason` | `text` | sim | Motivo |
| `ref` | `text` | sim | Referência a pagamento/ajuste |
| `created_by` | `uuid` | sim | Identidade do operador/autor; sem FK no DDL |
| `created_at` | `timestamptz` | não; `now()` | Data do lançamento |

Triggers recusam `UPDATE`, `DELETE` e `TRUNCATE`; tabela é append-only.

### 3.7 `job_events`

Eventos compactos de estado/progresso do runtime, distintos da transcrição do agente.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `tenant_id` | `uuid` | não | FK `tenants.id`; RLS forçada |
| `job_id` | `uuid` | não | FK `jobs.id` |
| `seq` | `integer` | não | Sequência monotônica por job |
| `type` | `text` | não | Tipo do evento |
| `code` | `text` | não | Código curto, não texto arbitrário |
| `created_at` | `timestamptz` | não; `now()` | Hora de gravação |

PK `(job_id, seq)` torna reenvio de evento idempotente. RLS usa `tenant_id`.

### 3.8 `audit_events`

Trilha append-only encadeada por tenant.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `tenant_id` | `uuid` | não | FK `tenants.id`; compõe PK; RLS forçada |
| `seq` | `bigint` | não | Sequência por tenant; compõe PK |
| `actor_type` | `text` | não | CHECK: `user`, `operator`, `system`, `agent` |
| `actor_id` | `text` | sim | Identidade do ator |
| `action` | `text` | não | Ação executada |
| `target` | `text` | sim | Alvo: tenant/job/finding/repositório etc. |
| `job_id` | `uuid` | sim | FK `jobs.id` |
| `params`, `result` | `jsonb` | sim | Dados mascarados de ação/resultado |
| `created_at` | `timestamptz` | não | Timestamp fornecido pela aplicação |
| `prev_hash`, `hash` | `text` | não | Hash anterior e SHA-256 da linha canônica |

PK `(tenant_id, seq)`. Triggers impedem update/delete/truncate. A política de retenção legal ainda está pendente; não há expurgo habilitado. O índice `audit_events_tenant_seq_idx` repete as colunas da PK e deve ser revisado por possível redundância.

### 3.9 `usage_meter`

Medição por job/etapa para custo, eficiência e qualidade.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não; `gen_random_uuid()` | PK |
| `tenant_id`, `job_id` | `uuid` | não | FKs para tenant e job; RLS forçada |
| `stage` | `text` | não | Etapa; sem CHECK no DDL |
| `model_id` | `text` | sim | Modelo quando aplicável |
| `input_tokens`, `output_tokens`, `cache_tokens` | `integer` | não; `0` | Tokens medidos |
| `duration_ms`, `files_read`, `lines_read`, `findings_count`, `prs_opened` | `integer` | não; `0` | Métricas de execução |
| `turns`, `context_tokens` | `integer` | não; `0` | Acrescentados em 0009 |
| `prompt_version`, `pi_version`, `extension_version` | `text` | sim | Versões técnicas |
| `skills` | `jsonb` | não; `[]` | IDs/versões, nunca texto da skill |
| `created_at` | `timestamptz` | não; `now()` | Criação |

Índices: `job_id`; `(tenant_id, created_at)`; `(tenant_id, model_id)`. Não é uma tabela de cobrança externa; `cost_cents` aparece apenas em benchmark.

### 3.10 `operator_sessions`

Sessões opacas do operador HIVE.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `uuid` | não; `gen_random_uuid()` | PK |
| `operator_id` | `uuid` | não | Sem FK para tabela de operadores no schema atual |
| `token_hash` | `text` | não | `UNIQUE`; só o hash do token é persistido |
| `created_at` | `timestamptz` | não; `now()` | Criação |
| `expires_at` | `timestamptz` | não | Expiração |
| `revoked_at` | `timestamptz` | sim | Revogação |
| `user_agent` | `text` | sim | User-Agent |
| `ip` | `inet` | sim | IP |

Sem RLS. Índices por operador e índice parcial de sessões não revogadas.

### 3.11 `job_transcript_events`

Transcrição filtrada do agente, separada dos eventos compactos de estado.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `tenant_id`, `job_id` | `uuid` | não | FKs; RLS forçada |
| `seq` | `integer` | não | Sequência por job |
| `kind` | `text` | não | CHECK: `thought`, `tool_call`, `tool_result`, `message` |
| `text` | `text` | não | Texto já filtrado/mascarado |
| `snippet_path`, `snippet_content` | `text` | sim | Evidência curta opcional |
| `snippet_truncated` | `boolean` | sim | Indica truncamento |
| `created_at` | `timestamptz` | não; `now()` | Criação |

PK `(job_id, seq)` e índice adicional sobre as mesmas colunas (potencial redundância). Não é append-only por trigger; retenção prevista depende de política definida.

### 3.12 `platform_kill_switch`

Controle operacional global, sem tenant/RLS.

| Coluna | Tipo | Nulo? / default | Regra |
|---|---|---|---|
| `id` | `boolean` | não; `true` | PK e CHECK `id`; existe uma linha singleton |
| `engaged` | `boolean` | não; `false` | Bloqueia novos jobs quando ligado |
| `engaged_by` | `uuid` | sim | Operador; sem FK |
| `engaged_at` | `timestamptz` | sim | Momento de acionamento |
| `reason` | `text` | sim | Motivo |
| `updated_at` | `timestamptz` | não; `now()` | Última alteração |

Uma linha com `engaged=false` é inserida pela migração.

### 3.13 `break_glass_requests` e `break_glass_approvals`

Acesso humano excepcional com prazo. Ambas têm RLS; a policy das aprovações consulta o tenant do pedido pai. A PK `(request_id, approver_id)` impede duplicar o mesmo aprovador no mesmo pedido, mas o DDL não exige exatamente duas aprovações nem impede que o solicitante aprove o próprio pedido; isso precisa ser validado pela aplicação.

- `break_glass_requests`: `id uuid PK DEFAULT gen_random_uuid()`, `tenant_id uuid FK NOT NULL`, `requested_by uuid NOT NULL` (sem FK), `reason text NOT NULL`, `requested_at timestamptz NOT NULL DEFAULT now()`, `expires_at timestamptz NOT NULL`, `revoked_at timestamptz NULL`. Índice em `tenant_id`.
- `break_glass_approvals`: `request_id uuid FK NOT NULL`, `approver_id uuid NOT NULL`, `approved_at timestamptz NOT NULL DEFAULT now()`, PK `(request_id, approver_id)`. `approver_id` não tem FK no DDL.

### 3.14 `skill_benchmark_runs`

Resultados internos de benchmark; sem `tenant_id` e sem RLS por serem dados de engenharia, não de cliente.

`id uuid PK DEFAULT gen_random_uuid()`, `skill_id text NOT NULL`, `version text NOT NULL`, `precision_score double precision NOT NULL`, `recall_score double precision NOT NULL`, `total_tokens bigint NOT NULL`, `cost_cents double precision NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`. Índice `(skill_id, created_at DESC)`. O schema não define CHECK de faixa para os scores.

### 3.15 `schema_migrations`

Tabela criada pelo runner de migrações, não por um arquivo numerado de aplicação: `version text PK`, `applied_at timestamptz NOT NULL DEFAULT now()`. A versão armazenada é o nome completo, por exemplo `0007_job_transcript`; por isso duas migrações com prefixo numérico `0007` continuam distintas.

## 4. Restrições, índices e políticas transversais

### RLS por tenant

As policies comparam `tenant_id` a `current_setting('app.tenant_id', true)` convertido para UUID. `TenantTx.run()` aplica `set_config(..., true)` dentro de transação, equivalente a `SET LOCAL`. Sem tenant configurado, a policy não retorna linha.

| Tabelas com RLS habilitada e `FORCE ROW LEVEL SECURITY` | Observação |
|---|---|
| `repositories`, `jobs`, `findings`, `credit_ledger` | Migração 0002 |
| `job_events` | Migração 0003 |
| `audit_events` | Migração 0004 |
| `usage_meter` | Migração 0005 |
| `job_transcript_events` | Migração `0007_job_transcript` |
| `break_glass_requests`, `break_glass_approvals` | Migração 0008; approvals herda tenant do pedido |

`tenants`, `users`, `operator_sessions`, `platform_kill_switch`, `skill_benchmark_runs` não usam RLS neste desenho (entidades globais/operacionais). Privilégios dos papéis de banco devem ser configurados em deploy para não contornar essas fronteiras.

### Índices declarados

- `jobs_queue_idx (created_at) WHERE status='queued'` — fila.
- `jobs_idempotency_key UNIQUE (tenant_id, created_by, idempotency_key) WHERE idempotency_key IS NOT NULL` e `jobs_tenant_created_idx (tenant_id, created_at DESC, id DESC)` — criação idempotente e histórico (0015).
- `repositories UNIQUE (tenant_id, github_id)` — repo único por tenant.
- `findings UNIQUE (tenant_id, job_id, fingerprint)` e índice parcial `(tenant_id, skill_id)`.
- `audit_events` PK `(tenant_id, seq)`, índice `(tenant_id, seq)` adicional, e índice parcial `(job_id) WHERE job_id IS NOT NULL`.
- `usage_meter (job_id)`, `(tenant_id, created_at)`, `(tenant_id, model_id)`.
- `operator_sessions (operator_id)` e índice parcial `(token_hash) WHERE revoked_at IS NULL`.
- `job_transcript_events` PK `(job_id, seq)` e índice adicional idêntico.
- `break_glass_requests (tenant_id)`.
- `skill_benchmark_runs (skill_id, created_at DESC)`.
- `job_events` PK `(job_id, seq)` dá unicidade/idempotência dos eventos.

Os índices adicionais de `audit_events(tenant_id,seq)` e `job_transcript_events(job_id,seq)` parecem duplicar os índices criados pelas respectivas PKs; avaliar em medição antes de removê-los.

### Triggers append-only

- `credit_ledger`: trigger recusa `UPDATE`/`DELETE` por linha e `TRUNCATE` por tabela.
- `audit_events`: mesma proteção; não é apagável por job. A retenção continua dependente de decisão jurídica/operacional.
- `job_transcript_events` não tem trigger append-only e pode ter retenção diferente da trilha de auditoria.

## 5. Funções de fila e runtime

Migração `0003_runtime` cria funções `SECURITY DEFINER` com `search_path = public`:

| Função | Efeito |
|---|---|
| `runtime_claim(p_runtime_id text)` | Seleciona um job `queued` por ordem de `created_at`, usa `FOR UPDATE SKIP LOCKED`, altera para `claimed`, grava dono/heartbeat e incrementa tentativa |
| `runtime_job_owner(p_job_id uuid)` | Devolve tenant, runtime dono e status do job, para autorizar heartbeat/event/result |
| `runtime_requeue_stale(p_grace_seconds integer)` | Localiza jobs sem heartbeat; volta para `queued` ou marca `failed` ao atingir `max_attempts`; limpa `claimed_by` |

A fila implementada é global; quota/concorrência por tenant ainda não é aplicada nessas funções. A migração comenta que grants explícitos de `EXECUTE` ao papel da aplicação devem ser restringidos quando esse papel for provisionado. Isso é pré-requisito de menor privilégio para produção.

## 6. Entidades conceituais ainda sem tabela física

O diagrama `docs/uml/07-classes-dominio.puml` é um modelo conceitual e contém entidades que não aparecem nas migrações atuais. **Não aparecem como tabelas físicas**:

- `Relatorio`: relatórios são derivados de findings/job; não há tabela própria de report.
- `PR`: não há entidade persistida de pull request/status/link.
- Pagamento, checkout, evento de pagamento, nota fiscal e assinatura.
- Associação de usuário a tenant, membership e roles por organização.
- Instalação GitHub, permissões/estado de revogação e webhook delivery idempotente.
- Registro de solicitação/resultado de exclusão de dados por job.

A coluna `usage_meter.prs_opened` é uma métrica, não uma relação/tabela de PR. O campo `credit_ledger.ref` pode carregar referência externa, mas não substitui tabela de pagamento.

## 7. Observações técnicas e pendências de integridade

1. `severity`, `stage`, `band`, `failure_code`, `dismiss_reason` e vários campos de evento são `text`; nem todos têm CHECK no banco. A aplicação deve validar listas fechadas na fronteira.
2. `cvss` usa `numeric(3,1)`, mas o DDL atual não estabelece faixa máxima 10.0.
3. As FKs não são compostas com `tenant_id`; combinar valores de tenants diferentes é tecnicamente possível se o serviço escrever dados inconsistentes. Preservar as validações por tenant e avaliar FKs compostas em migração futura.
4. `operator_id`, `requested_by`, `approver_id`, `engaged_by` e `created_by` não têm sempre FK para uma tabela de identidade, o que limita integridade referencial e trilha de autoria.
5. RLS depende do uso obrigatório de `TenantTx` para toda consulta de dado de cliente e da configuração correta dos papéis PostgreSQL, incluindo functions `SECURITY DEFINER`.
6. Ledger de créditos e auditoria são append-only, enquanto o produto também precisa suportar solicitação de exclusão. A política deverá distinguir conteúdo removível, evidência/transcrição com TTL e registros legalmente retidos.
7. O ERD mostra o **DDL atual**; não afirma que o fluxo de runtime, a exclusão ou o acesso do cliente estejam completos.

## 8. Fonte de verdade e exportação

- Diagrama Mermaid completo: [`ERD.mmd`](ERD.mmd). Pode ser visualizado em viewers compatíveis com Mermaid e exportado para SVG/PNG; o código usa somente entidades/relacionamentos extraídos do schema atual.
- Migrações: `db/migrations/*.up.sql` e seus pares `.down.sql`.
- Tipagem de aplicação: `src/app/database/database.ts`.
- Runner: `src/db/migrate.ts`; nomes completos de migração são armazenados em `schema_migrations`.
