-- KAN-45: API do runtime. Os eventos de progresso (RF-JOB-12) são gravados aqui;
-- tenant_id entra além dos campos da seção 7 porque a RLS (0002) isola por tenant.

create table job_events (
  tenant_id  uuid not null references tenants(id),
  job_id     uuid not null references jobs(id),
  seq        int  not null,
  type       text not null,
  code       text not null,
  created_at timestamptz not null default now(),
  -- reenvio do mesmo lote pelo runtime não duplica evento
  primary key (job_id, seq)
);

alter table job_events enable row level security;
alter table job_events force  row level security;

create policy tenant_isolation on job_events
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- O runtime não tem acesso ao banco e chega sem saber o tenant: precisa de uma
-- porta por chamada. Estas três funções são as únicas que atravessam tenants, e
-- todas agem sobre um job (ou sobre a fila), nunca sobre um tenant escolhido.
-- security definer roda como o dono da função, e as tabelas usam force row level
-- security (0002): o dono precisa de bypassrls para a fila ser visível. Em
-- desenvolvimento a migração roda como superusuário; em produção o papel da API
-- entra com KAN-25 e é ele que deve possuir estas funções.
-- ponytail: sem grant explícito ao papel da aplicação, porque ele ainda não
-- existe. Restringir execute quando for provisionado.

create function runtime_claim(p_runtime_id text)
returns jobs
language plpgsql security definer set search_path = public as $$
declare claimed jobs;
begin
  -- Seção 8.2. ponytail: limite por tenant da RN-18 (tenants.quotas) fica para
  -- quando a cota for cobrada; hoje a fila é global.
  with next as (
    select id from jobs
     where status = 'queued'
     order by created_at
     for update skip locked
     limit 1
  )
  update jobs j
     set status = 'claimed',
         claimed_by = p_runtime_id,
         heartbeat_at = now(),
         attempt = attempt + 1
    from next
   where j.id = next.id
  returning j.* into claimed;
  return claimed;
end;
$$;

create function runtime_job_owner(p_job_id uuid)
returns table (tenant_id uuid, claimed_by text, status text)
language sql security definer set search_path = public as $$
  select j.tenant_id, j.claimed_by, j.status from jobs j where j.id = p_job_id;
$$;

-- Job sem heartbeat volta para a fila e o attempt sobe; ao passar de P-08
-- (jobs.max_attempts) vira failed, conforme a máquina de estados.
create function runtime_requeue_stale(p_grace_seconds integer)
returns table (job_id uuid, tenant_id uuid, new_status text)
language sql security definer set search_path = public as $$
  with stale as (
    select id, attempt, max_attempts from jobs
     where status in ('claimed', 'fetching', 'scanning', 'analyzing')
       and heartbeat_at < now() - make_interval(secs => p_grace_seconds)
     for update skip locked
  ), moved as (
    update jobs j
       set status = case when s.attempt >= s.max_attempts then 'failed' else 'queued' end,
           failure_code = case when s.attempt >= s.max_attempts
                               then coalesce(j.failure_code, 'heartbeat_lost')
                               else j.failure_code end,
           finished_at = case when s.attempt >= s.max_attempts then now() else j.finished_at end,
           claimed_by = null
      from stale s
     where j.id = s.id
    returning j.id as job_id, j.tenant_id as tenant_id, j.status as new_status
  )
  select moved.job_id, moved.tenant_id, moved.new_status from moved;
$$;
