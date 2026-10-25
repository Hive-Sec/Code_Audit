-- KAN-91 (T-23 contínuo): resultado do benchmark guardado junto da versão
-- que o produziu, para comparar a troca de modelo/prompt/Pi/extensão/skill
-- contra a execução anterior. Dado de engenharia interna, não de cliente —
-- sem tenant_id, sem RLS, mesmo raciocínio de `users` (0001).

create table skill_benchmark_runs (
  id          uuid primary key default gen_random_uuid(),
  skill_id    text not null,
  -- Identifica a combinação testada: versão do modelo, do prompt, do Pi, da
  -- extensão ou da própria skill — texto livre de versão, nunca prompt ou
  -- trecho de código.
  version     text not null,
  precision_score double precision not null,
  recall_score    double precision not null,
  total_tokens    bigint not null,
  cost_cents      double precision not null,
  created_at  timestamptz not null default now()
);

create index skill_benchmark_runs_skill_idx on skill_benchmark_runs (skill_id, created_at desc);
