drop trigger if exists credit_ledger_no_truncate on credit_ledger;
drop trigger if exists credit_ledger_no_update_delete on credit_ledger;
drop function if exists credit_ledger_immutable();
drop table if exists credit_ledger;
drop table if exists findings;
drop table if exists jobs;
drop table if exists repositories;
drop table if exists users;
drop table if exists tenants;
