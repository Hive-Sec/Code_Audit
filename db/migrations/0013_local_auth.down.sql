drop table login_attempts;

drop index users_local_login_key;

alter table users drop constraint users_credential_check;

alter table users
  drop column disabled_at,
  drop column must_change_password,
  drop column role,
  drop column password_hash;

-- Usuário só local (sem github_id) não cabe no esquema anterior: a reversão
-- falha aqui em vez de apagar contas em silêncio.
alter table users alter column github_id set not null;
