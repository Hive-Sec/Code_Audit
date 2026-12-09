-- KAN-95: criação de job pela API com cabeçalho `Idempotency-Key` opcional.
-- A mesma chave do mesmo usuário no mesmo tenant devolve o mesmo job; o índice
-- único fecha a corrida de duas requisições simultâneas com a mesma chave.

alter table jobs
  add column idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 1 and 64);

create unique index jobs_idempotency_key
  on jobs (tenant_id, created_by, idempotency_key)
  where idempotency_key is not null;

-- Histórico paginado (mais recentes primeiro) por tenant.
create index jobs_tenant_created_idx on jobs (tenant_id, created_at desc, id desc);
