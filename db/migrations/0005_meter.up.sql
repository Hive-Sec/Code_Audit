-- KAN-48 / RF-CRD-04: medição de uso por job e etapa. Cada etapa de cada job
-- grava uma linha com os tokens, a duração, os arquivos e linhas lidas. O
-- débito no ledger usa a soma dos tokens para calcular o custo (RN-11).

create table usage_meter (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id),
  job_id     uuid not null references jobs(id),
  stage      text not null,             -- fetching, scanning, analyzing
  model_id   text,                      -- qual modelo foi chamado, se houver
  input_tokens   int not null default 0,
  output_tokens  int not null default 0,
  cache_tokens   int not null default 0,
  duration_ms    int not null default 0, -- tempo total da etapa em ms
  files_read     int not null default 0,
  lines_read     int not null default 0,
  findings_count int not null default 0,
  prs_opened     int not null default 0,
  created_at timestamptz not null default now()
);

alter table usage_meter enable row level security;
alter table usage_meter force  row level security;

create policy tenant_isolation on usage_meter
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create index usage_meter_job_idx on usage_meter (job_id);
