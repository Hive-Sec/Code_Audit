-- Banco de teste da PoC D-19. Rodar como superusuário; a aplicação conecta como hive_app.
drop schema if exists public cascade;
create schema public;

do $$
begin
  if not exists (select from pg_roles where rolname = 'hive_app') then
    create role hive_app login password 'app' nosuperuser nobypassrls;
  end if;
end $$;

create table jobs (
  id         uuid primary key,
  tenant_id  uuid not null,
  status     text not null,
  created_at timestamptz not null default now()
);
create index jobs_queue_idx on jobs (created_at) where status = 'queued';

alter table jobs enable row level security;
alter table jobs force row level security;
-- Sem o SET LOCAL a configuração vem vazia e a política não casa com nenhuma linha.
create policy tenant_isolation on jobs
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

grant usage on schema public to hive_app;
grant select, insert, update, delete on jobs to hive_app;
