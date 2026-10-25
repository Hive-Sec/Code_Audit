-- KAN-51 (RN-34, P-14): eventos filtrados da transcrição do agente, um por
-- chamada a filterTranscriptEvent. Separada de job_events (RF-JOB-12): aquela
-- é progresso de estado (tipo/código); esta é o que o agente fez — pensamento,
-- chamada e resultado de ferramenta, mensagem — já mascarado (RN-33) e com
-- qualquer trecho de código cortado para evidência curta (RN-34), para o
-- console interno acompanhar em tempo real (SSE) e depois reler.

create table job_transcript_events (
  tenant_id         uuid    not null references tenants(id),
  job_id            uuid    not null references jobs(id),
  seq               int     not null,
  kind              text    not null check (kind in ('thought', 'tool_call', 'tool_result', 'message')),
  text              text    not null,
  snippet_path      text,
  snippet_content   text,
  snippet_truncated boolean,
  created_at        timestamptz not null default now(),
  primary key (job_id, seq)
);

alter table job_transcript_events enable row level security;
alter table job_transcript_events force  row level security;

create policy tenant_isolation on job_transcript_events
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create index job_transcript_events_job_idx on job_transcript_events (job_id, seq);

-- P-14 (retenção de evidência e diffs, em dias) ainda está em parecer
-- (Proposta Q1, docs/requisitos §3.3/§RNF-32). Sem o número decidido não há
-- job de expurgo; quando existir, entra como DELETE por created_at — esta
-- tabela não é append-only por trigger, diferente de audit_events, porque é
-- histórico de exibição de console, não trilha de auditoria.
