# HIVE skills — hive-review, hive-vuln-* and hive-control-*

`hive-review` (KAN-59) is the method skill: it runs first on every analysis
job, maps the attack surface (entry points, trust boundaries, sinks),
prioritizes where to spend the review budget, and records coverage via the
`coverage_record` tool — `area x skill_id x result` — so RF-IA-14's coverage
registry is auditable instead of implicit. It never judges a finding itself;
it hands each traced path to the matching `hive-vuln-*`/`hive-lang-*`/
`hive-control-*` skill, which calls `finding_record` (now carrying
`skill_id`/`skill_version`/`cwe`, so a finding traces back to the skill that
produced it).

## hive-vuln-*

Vulnerability-layer skills for the review methodology (spec §9.7, D-22). Each
skill teaches the agent one vulnerability class: the insecure pattern, the
data path from source to sink, and a common false positive — never an exploit
or a live test. These skills only ever run against a local, read-only clone;
the Pi tool allowlist (§9.1) has no network and no shell, so nothing here
assumes either.

Written in HIVE's own words per the D-22 rule: sources are cited by
identifier (ASVS 5.0.0 chapter, OWASP Top 10:2025 category, CWE number), never
copied verbatim from a CC BY-SA source. Each skill lists its `Sources` at the
end. Third-party skill content (D-23) informed the choice of what to cover,
never the wording.

| Skill | CWE | Top 10:2025 | ASVS 5.0.0 |
|---|---|---|---|
| `hive-vuln-xss` | CWE-79 | A05 Injection | V1 Encoding & Sanitization, V3 Web Frontend Security |
| `hive-vuln-sqli` | CWE-89 | A05 Injection | V1 Encoding & Sanitization |
| `hive-vuln-command-injection` | CWE-78 | A05 Injection | V1 Encoding & Sanitization |
| `hive-vuln-path-traversal` | CWE-22 | A01 Broken Access Control | V5 File Handling |
| `hive-vuln-ssrf` | CWE-918 | A01 Broken Access Control | V4 API & Web Service, V2 Validation & Business Logic |
| `hive-vuln-deserialization` | CWE-502 | A08 Software or Data Integrity Failures | V5 File Handling, V15 Secure Coding |
| `hive-vuln-csrf` | CWE-352 | A01 Broken Access Control | V4 API & Web Service, V7 Session Management |
| `hive-vuln-business-logic` | CWE-840 | A06 Insecure Design | V2 Validation & Business Logic |
| `hive-vuln-backdoors` | CWE-506, CWE-912 | A08 Software or Data Integrity Failures | V15 Secure Coding |

## hive-control-* (KAN-60)

Same format as `hive-vuln-*`, for an authentication/authorization/input
control instead of a single vulnerability class. `hive-control-authorization`
doubles as the review lens for HIVE's own `tenant_id` + RLS code (§7), the
same way `hive-vuln-business-logic` doubles for credit/job-state code.

| Skill | CWE | Top 10:2025 | ASVS 5.0.0 |
|---|---|---|---|
| `hive-control-authentication` | CWE-287, CWE-640, CWE-384 | A07 Authentication Failures | V6 Authentication, V7 Session Management |
| `hive-control-authorization` | CWE-862, CWE-863, CWE-639 | A01 Broken Access Control | V8 Authorization |
| `hive-control-input-validation` | CWE-20, CWE-179 | A05 Injection | V2 Validation & Business Logic, V1 Encoding & Sanitization |

## Status

**Draft**, ahead of T-23 quality measurement. Not yet copied into a Pi
package build; `model_ids`/`catalog_version` wiring (and real
`skill_version` values — every HIVE skill uses a placeholder `"1.0.0"`
today) is tracked separately. `hive-lang-*` from the same §9.7 layer is not
yet written (KAN-61).
