-- KAN-96 (RF-JOB-11, RN-31, RNF-32, D-25): limpeza do diretório efêmero ao fim
-- do job e exclusão solicitada coordenada entre API (VPS A) e worker (VPS B).
--
-- retention_receipts: um registro por limpeza reportada pelo worker, com sucesso
-- ou falha. Falha também é gravada — nunca vira "sem dado"; a limpeza só conta
-- como feita com outcome = 'purged' e verified = true.
--
-- job_deletion_requests: uma linha por job (a PK é o próprio job_id, o que torna
-- a solicitação idempotente). Fica em 'awaiting_runtime' até chegar um
-- comprovante verificado de purpose = 'deletion' vindo da VPS B.

create table retention_receipts (
  id             bigserial   primary key,
  tenant_id      uuid        not null references tenants(id),
  job_id         uuid        not null references jobs(id),
  runtime_id     text        not null,
  purpose        text        not null check (purpose in ('job_end', 'deletion')),
  outcome        text        not null check (outcome in ('purged', 'failed')),
  -- sha256 do comprovante (src/runtime/receipt.ts); ausente quando falhou
  receipt_sha256 text,
  failure_code   text,
  purged_count   int         not null default 0 check (purged_count >= 0),
  -- hora informada pelo worker; created_at é a hora em que a API recebeu
  purged_at      timestamptz,
  verified       boolean     not null,
  created_at     timestamptz not null default now(),
  check ((outcome = 'purged') = (receipt_sha256 is not null)),
  check ((outcome = 'failed') = (failure_code is not null)),
  check (not verified or outcome = 'purged')
);

-- o retry do mesmo comprovante não duplica linha
create unique index retention_receipts_dedup_idx
  on retention_receipts (job_id, purpose, receipt_sha256)
  where receipt_sha256 is not null;

create index retention_receipts_job_idx on retention_receipts (job_id, created_at);

alter table retention_receipts enable row level security;
alter table retention_receipts force  row level security;

create policy tenant_isolation on retention_receipts
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create table job_deletion_requests (
  job_id         uuid        primary key references jobs(id),
  tenant_id      uuid        not null references tenants(id),
  requested_by   uuid        not null,
  actor_type     text        not null check (actor_type in ('user', 'operator', 'system')),
  reason         text,
  status         text        not null check (status in ('awaiting_runtime', 'completed')),
  requested_at   timestamptz not null default now(),
  -- quando a API apagou os dados elegíveis da VPS A (mesma transação da solicitação)
  data_purged_at timestamptz not null,
  confirmed_at   timestamptz,
  -- comprovante da VPS B; nulo quando o job nunca foi entregue a um worker
  receipt_id     bigint      references retention_receipts(id),
  check ((status = 'completed') = (confirmed_at is not null))
);

create index job_deletion_requests_pending_idx
  on job_deletion_requests (requested_at) where status = 'awaiting_runtime';

alter table job_deletion_requests enable row level security;
alter table job_deletion_requests force  row level security;

create policy tenant_isolation on job_deletion_requests
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- O worker não sabe o tenant e não acessa o banco: esta é a porta para ele
-- descobrir o que apagar, no mesmo padrão das funções runtime_* de 0003. Só
-- devolve job_id — nenhum dado do tenant atravessa.
-- ponytail: mesmo pendente de 0003 — restringir EXECUTE ao papel da API
-- quando ele for provisionado (KAN-25).
create function runtime_pending_deletions(p_limit integer)
returns table (job_id uuid, requested_at timestamptz)
language sql security definer set search_path = public as $$
  select d.job_id, d.requested_at
    from job_deletion_requests d
   where d.status = 'awaiting_runtime'
   order by d.requested_at
   limit greatest(1, least(p_limit, 500));
$$;
