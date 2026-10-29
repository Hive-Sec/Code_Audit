-- KAN-52 (RF-ADM-04, RN-05, T-18): acesso humano excepcional ao conteúdo de
-- um tenant só por break-glass — pedido com motivo, prazo fixo, e exatamente
-- duas pessoas diferentes do solicitante aprovando. Duas tabelas: o pedido
-- (um motivo, uma janela) e as aprovações (uma linha por aprovador, no
-- máximo uma por pessoa — unique em (request_id, approver_id) já impede
-- aprovação dupla da mesma pessoa).

create table break_glass_requests (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id),
  requested_by uuid not null,
  reason       text not null,
  requested_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz
);

create table break_glass_approvals (
  request_id  uuid not null references break_glass_requests(id),
  approver_id uuid not null,
  approved_at timestamptz not null default now(),
  primary key (request_id, approver_id)
);

alter table break_glass_requests  enable row level security;
alter table break_glass_requests  force  row level security;
alter table break_glass_approvals enable row level security;
alter table break_glass_approvals force  row level security;

create policy tenant_isolation on break_glass_requests
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- break_glass_approvals não tem tenant_id próprio (seria redundante com o do
-- pedido); a policy junta pelo pedido, igual à proposta de tenants/users.
create policy tenant_isolation on break_glass_approvals
  using (
    request_id in (
      select id from break_glass_requests
       where tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  )
  with check (
    request_id in (
      select id from break_glass_requests
       where tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  );

create index break_glass_requests_tenant_idx on break_glass_requests (tenant_id);
