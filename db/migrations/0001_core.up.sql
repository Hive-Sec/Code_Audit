-- Seção 7 da spec: tabelas centrais (jobs, findings, credit_ledger) e as que
-- elas referenciam (tenants, users, repositories). As demais entidades e a RLS
-- entram em migrações seguintes (KAN-41).

create table tenants (
  id        uuid primary key,
  name      text not null,
  status    text not null default 'active'
            check (status in ('active', 'suspended', 'closed')),
  key_ref   text,                                -- referência da chave do tenant (RF-TEN-03)
  quotas    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table users (
  id           uuid primary key,
  github_id    bigint not null unique,
  login        text not null,
  email        text,
  totp_enabled boolean not null default false,   -- 2FA (RF-AUT-04)
  created_at   timestamptz not null default now()
);

create table repositories (
  id             uuid primary key,
  tenant_id      uuid not null references tenants(id),
  github_id      bigint not null,
  full_name      text not null,
  visibility     text not null check (visibility in ('public', 'private', 'internal')),
  default_branch text not null,
  size_kb        bigint,
  band           text,                           -- faixa do repositório
  created_at     timestamptz not null default now(),
  unique (tenant_id, github_id)
);

create table jobs (
  id               uuid primary key,
  tenant_id        uuid not null references tenants(id),
  repository_id    uuid not null references repositories(id),
  commit_sha       text not null,
  mode             text not null check (mode in ('scan', 'fix')),
  status           text not null check (status in (
                     'draft', 'awaiting_confirm', 'queued', 'claimed', 'fetching',
                     'scanning', 'analyzing', 'awaiting_approval', 'publishing',
                     'completed', 'failed', 'canceled', 'expired')),  -- seção 8.1
  scope            jsonb not null,               -- diretórios incluídos e excluídos
  band             text not null,                -- faixa do repositório
  attempt          int  not null default 0,
  max_attempts     int  not null,                -- P-08
  reserved_credits bigint not null,
  charged_credits  bigint,
  claimed_by       text,                         -- id do runtime
  heartbeat_at     timestamptz,
  failure_code     text,
  prompt_version   text,
  catalog_version  text,
  tool_versions    jsonb,                        -- gitleaks, trivy, osv, semgrep e bases
  model_ids        jsonb,
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  finished_at      timestamptz
);

create index jobs_queue_idx on jobs (created_at) where status = 'queued';

create table findings (
  id             uuid primary key,
  tenant_id      uuid not null references tenants(id),
  job_id         uuid not null references jobs(id),
  repository_id  uuid not null references repositories(id),
  fingerprint    text not null,
  source         text not null
                 check (source in ('gitleaks', 'trivy', 'osv', 'agent', 'injection')),
  rule_id        text,
  title          text not null,
  severity       text not null,
  cvss           numeric(3,1),
  file_path      text,
  line_start     int,
  line_end       int,
  evidence_enc   bytea,                          -- sempre mascarada na origem
  impact         text,
  fix_text       text,
  confidence     text not null check (confidence in ('high', 'medium', 'low')),
  status         text not null default 'open',
  dismiss_reason text,                           -- lista fechada
  first_seen_job uuid references jobs(id),
  created_at     timestamptz not null default now(),
  unique (tenant_id, job_id, fingerprint)
);

create table credit_ledger (
  id         bigserial primary key,
  tenant_id  uuid not null references tenants(id),
  job_id     uuid references jobs(id),
  entry_type text not null check (entry_type in
             ('grant', 'topup', 'reserve', 'release', 'debit', 'refund', 'adjust')),
  amount     bigint not null,                    -- positivo ou negativo
  reason     text,
  ref        text,                               -- id do pagamento ou do ajuste
  created_by uuid,
  created_at timestamptz not null default now()
);

-- Razão imutável: o trigger vale para qualquer papel, inclusive o dono da tabela.
-- A revogação de update/delete ao papel da aplicação entra com a RLS (KAN-41).
create function credit_ledger_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'credit_ledger is append-only (% blocked)', tg_op;
end;
$$;

create trigger credit_ledger_no_update_delete
  before update or delete on credit_ledger
  for each row execute function credit_ledger_immutable();

create trigger credit_ledger_no_truncate
  before truncate on credit_ledger
  for each statement execute function credit_ledger_immutable();
