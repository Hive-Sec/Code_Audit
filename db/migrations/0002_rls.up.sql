-- KAN-41: RLS por transação (RF-TEN) nas tabelas por tenant criadas em 0001.
-- tenants e users ficam fora: a primeira não tem tenant_id (é o próprio tenant),
-- a segunda é compartilhada entre tenants (login via GitHub).

alter table repositories   enable row level security;
alter table repositories   force  row level security;
alter table jobs           enable row level security;
alter table jobs           force  row level security;
alter table findings       enable row level security;
alter table findings       force  row level security;
alter table credit_ledger  enable row level security;
alter table credit_ledger  force  row level security;

-- nullif(..., '') faz a comparação falhar (não dar erro) quando a transação
-- não chamou set_config('app.tenant_id', ...) — nenhuma linha casa, por design.
create policy tenant_isolation on repositories
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy tenant_isolation on jobs
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy tenant_isolation on findings
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy tenant_isolation on credit_ledger
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
