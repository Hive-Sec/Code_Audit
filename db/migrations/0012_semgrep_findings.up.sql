alter table findings
  drop constraint findings_source_check;

alter table findings
  add constraint findings_source_check
  check (source in ('gitleaks', 'trivy', 'osv', 'semgrep', 'agent', 'injection'));
