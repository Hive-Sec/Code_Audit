-- KAN-90 (RF-IA-15, RF-FND-05): fecha a lacuna entre o Finding normalizado
-- (src/normalizer/normalize.ts já carrega cwe/skill_id/skill_version desde
-- o KAN-59) e a tabela — findings.repository.ts descartava esses três
-- campos ao gravar, o que impedia medir qualidade por skill. Também trava o
-- ciclo de vida do finding (RF-FND-05) num check: sem isso, status aceitava
-- qualquer texto.

alter table findings
  add column cwe            text,
  add column skill_id       text,
  add column skill_version  text;

-- O default e os valores já gravados ("open") continuam válidos dentro da
-- lista fechada da RF-FND-05.
alter table findings
  add constraint findings_status_check
  check (status in ('open', 'in_fix', 'pr_opened', 'fixed', 'false_positive', 'risk_accepted'));

create index findings_tenant_skill_idx on findings (tenant_id, skill_id) where skill_id is not null;
