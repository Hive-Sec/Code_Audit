drop index repositories_local_name_key;

alter table repositories drop constraint repositories_source_identity_check;

-- Projeto local (sem github_id) não cabe no esquema anterior: a reversão falha
-- aqui em vez de apagar repositórios (e seus jobs/findings) em silêncio.
alter table repositories alter column github_id set not null;

alter table repositories
  drop column local_name,
  drop column source;
