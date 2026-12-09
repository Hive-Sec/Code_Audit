drop index jobs_tenant_created_idx;

drop index jobs_idempotency_key;

alter table jobs drop column idempotency_key;
