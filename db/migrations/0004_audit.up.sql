-- KAN-54 / RNF-30: trilha de auditoria append-only com hash encadeado.
-- Uma linha por ação de agente (RF-AUD-01), de usuário/administrador (RF-AUD-02)
-- ou do próprio sistema, na ordem `seq` do tenant. A cadeia é por tenant: cada
-- linha carrega o hash da anterior, então adulterar qualquer campo quebra a
-- verificação dali em diante.

create table audit_events (
  tenant_id  uuid   not null references tenants(id),
  seq        bigint not null,
  actor_type text   not null check (actor_type in ('user', 'operator', 'system', 'agent')),
  actor_id   text,
  action     text   not null,           -- create_job, approve_gate, grant_credit, ...
  target     text,                      -- repositório, job, finding, tenant
  job_id     uuid   references jobs(id),
  params     jsonb,                     -- parâmetros da ação, já mascarados (RN-33)
  result     jsonb,                     -- resultado ou erro
  created_at timestamptz not null,      -- hora da ação, enviada pela aplicação
  prev_hash  text   not null,           -- hash da linha anterior; gênese = 64 zeros
  hash       text   not null,           -- sha256 hex de prev_hash + linha canônica
  primary key (tenant_id, seq)
);

-- Mesmo padrão do razão de créditos: trigger vale para qualquer papel, inclusive
-- o dono da tabela, então nem superusuário corrige uma linha sem quebrar a cadeia.
create function audit_events_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_events is append-only (% blocked)', tg_op;
end;
$$;

create trigger audit_events_no_update_delete
  before update or delete on audit_events
  for each row execute function audit_events_immutable();

create trigger audit_events_no_truncate
  before truncate on audit_events
  for each statement execute function audit_events_immutable();

alter table audit_events enable row level security;
alter table audit_events force  row level security;

create policy tenant_isolation on audit_events
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Leitura da trilha é sempre "tudo do tenant em ordem de cadeia" ou "tudo de um
-- job"; os dois índices cobrem esses caminhos.
create index audit_events_tenant_seq_idx on audit_events (tenant_id, seq);
create index audit_events_job_idx       on audit_events (job_id) where job_id is not null;

-- RF-AUD-04: a retenção da trilha (P-05) é configurada à parte da evidência e
-- não é apagada por job. ponytail: o prazo de P-05 ainda não foi decidido (parecer
-- jurídico), então não há job de expurgo; quando o valor existir, o expurgo entra
-- como drop de partição por mês, não como DELETE (que o trigger acima bloqueia).
