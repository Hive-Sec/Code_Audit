-- KAN-95: projeto local (D-26). O código auditado vem de um subdiretório de
-- HIVE_PROJECTS_DIR, sem identidade GitHub: github_id passa a aceitar nulo e
-- a origem do repositório vira coluna própria. Cada origem exige o seu
-- identificador (github → github_id, local → local_name).

alter table repositories alter column github_id drop not null;

alter table repositories
  add column source text not null default 'github'
    check (source in ('github', 'local')),
  add column local_name text;

alter table repositories
  add constraint repositories_source_identity_check
  check (
    (source = 'github' and github_id is not null)
    or (source = 'local' and local_name is not null)
  );

-- Um projeto local por nome dentro do tenant (o nome é o subdiretório).
create unique index repositories_local_name_key
  on repositories (tenant_id, local_name)
  where source = 'local';
