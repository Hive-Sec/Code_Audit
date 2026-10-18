drop policy tenant_isolation on credit_ledger;
drop policy tenant_isolation on findings;
drop policy tenant_isolation on jobs;
drop policy tenant_isolation on repositories;

alter table credit_ledger  no force row level security;
alter table credit_ledger  disable row level security;
alter table findings       no force row level security;
alter table findings       disable row level security;
alter table jobs           no force row level security;
alter table jobs           disable row level security;
alter table repositories   no force row level security;
alter table repositories   disable row level security;
