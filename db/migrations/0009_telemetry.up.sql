-- KAN-88 (RF-IA-15): telemetria do agente por etapa — além dos tokens já
-- gravados no KAN-48, acrescenta o que falta para medir custo e qualidade
-- por versão: turnos, tamanho do contexto, versão do prompt/Pi/extensão e
-- as skills carregadas nessa etapa. Só métrica e identificador — nenhuma
-- dessas colunas aceita texto livre (prompt, trecho de código, segredo).

alter table usage_meter
  add column turns             int  not null default 0,
  add column context_tokens    int  not null default 0,
  add column prompt_version    text,
  add column pi_version        text,
  add column extension_version text,
  -- array de {"id": "hive-review", "version": "1.0.0"}; nunca o texto da skill.
  add column skills            jsonb not null default '[]'::jsonb;

create index usage_meter_tenant_created_idx on usage_meter (tenant_id, created_at);
create index usage_meter_tenant_model_idx   on usage_meter (tenant_id, model_id);
