-- KAN-50: kill switch do operador. Estado operacional da plataforma, não um
-- dado de tenant — por isso é uma linha única, sem RLS, como os controles de
-- `tenants` (0001). O cancelamento de cada job em andamento continua
-- passando por `jobs`/`audit_events` normalmente (por tenant); esta tabela
-- só guarda se o motor está, agora, aceitando job novo.

create table platform_kill_switch (
  id          boolean     primary key default true check (id),
  engaged     boolean     not null default false,
  engaged_by  uuid,
  engaged_at  timestamptz,
  reason      text,
  updated_at  timestamptz not null default now()
);

insert into platform_kill_switch (id, engaged) values (true, false);
