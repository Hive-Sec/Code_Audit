-- KAN-42: sessão opaca do operador da consultoria, para entrar no console
-- interno. Sem RLS e sem tenant_id, como `users` (0001) — operador é
-- identidade da plataforma, não dado de um tenant; o tenant só entra quando
-- o operador escolhe qual console está acessando (trilha em audit_events).

create table operator_sessions (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid        not null,
  -- sha256 hex do token opaco; o token em claro nunca é persistido (RN-33).
  token_hash  text        not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  user_agent  text,
  ip          inet
);

create index operator_sessions_operator_idx on operator_sessions (operator_id);

-- Busca de validação é sempre por hash ainda não expirado/revogado.
create index operator_sessions_active_idx on operator_sessions (token_hash)
  where revoked_at is null;
