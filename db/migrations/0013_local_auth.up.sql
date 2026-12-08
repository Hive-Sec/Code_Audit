-- KAN-75: autenticação local por usuário e senha (modelo Grafana). O usuário
-- local não tem identidade GitHub, então github_id passa a aceitar nulo; todo
-- usuário precisa ter ao menos uma das duas credenciais.

alter table users alter column github_id drop not null;

alter table users
  add column password_hash text,                 -- argon2id (Bun.password); nunca a senha
  add column role text not null default 'member'
    check (role in ('admin', 'member')),
  add column must_change_password boolean not null default false,
  add column disabled_at timestamptz;

alter table users
  add constraint users_credential_check
  check (password_hash is not null or github_id is not null);

-- O login local é por `login`: dois usuários com senha não podem compartilhar o nome.
create unique index users_local_login_key on users (login)
  where password_hash is not null;

-- Falhas de login para o limite por usuário + IP (5 em 15 minutos). Sem RLS e
-- sem tenant_id, como `users`: o login acontece antes de existir sessão.
create table login_attempts (
  id         bigserial primary key,
  username   text not null,
  ip         inet,
  created_at timestamptz not null default now()
);

create index login_attempts_username_created_idx
  on login_attempts (username, created_at);
