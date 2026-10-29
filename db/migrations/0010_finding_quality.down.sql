drop index findings_tenant_skill_idx;
alter table findings
  drop constraint findings_status_check,
  drop column cwe,
  drop column skill_id,
  drop column skill_version;
