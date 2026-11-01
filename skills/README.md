# HIVE skills — hive-review, hive-control-security-pipeline, hive-vuln-*, hive-control-* and hive-lang-*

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

## hive-control-security-pipeline

`hive-control-security-pipeline` reviews each target repository's own CI and
security automation, adapting to the workflows, languages, package managers,
and IaC actually present. It reads pipeline definitions but never executes
the customer's scripts. It distinguishes HIVE's real scanner capabilities
(gitleaks, local Semgrep rules, Trivy, OSV-Scanner) from external tools and
from controls that the HIVE job does not provide (such as history-range
Gitleaks, `pip-audit`, or Hadolint). It is selected for every review and
records coverage with `coverage_record`.

## hive-control-* (KAN-60)

Same format as `hive-vuln-*`, for an authentication/authorization/input or
pipeline control instead of a single vulnerability class. `hive-control-authorization`
doubles as the review lens for HIVE's own `tenant_id` + RLS code (§7), the
same way `hive-vuln-business-logic` doubles for credit/job-state code.

| Skill | CWE | Top 10:2025 | ASVS 5.0.0 |
|---|---|---|---|
| `hive-control-authentication` | CWE-287, CWE-640, CWE-384 | A07 Authentication Failures | V6 Authentication, V7 Session Management |
| `hive-control-authorization` | CWE-862, CWE-863, CWE-639 | A01 Broken Access Control | V8 Authorization |
| `hive-control-input-validation` | CWE-20, CWE-179 | A05 Injection | V2 Validation & Business Logic, V1 Encoding & Sanitization |
| `hive-control-security-pipeline` | CWE-693, CWE-829, CWE-1104, CWE-732 | OWASP CI/CD Security Risks 2023 | — |

## hive-lang-* (KAN-61)

Language/framework-specific skills for the two D-06 stacks (JS/TS and
Python). These add API-level detail (which call is the sink, which call is
the actual safe idiom in that framework) on top of the generic `hive-vuln-*`
classes rather than repeating them — `hive-lang-js-ts` doubles as a review
lens for HIVE's own NestJS code (§9). Informed by the shortlisted
third-party candidates (`typescript-security-review`,
`python-security-scan` in `third-party/skills-candidates.json`, D-23) —
read in full at their pinned commit, never copied; their own "adaptations"
notes (strip Bash/npm audit/scripts, update the Top 10 edition) describe
work that in practice became writing this content fresh in HIVE's words,
the same outcome `jeffallan-claude-skills-lang-pack` reached for the other
languages.

| Skill | CWE | Top 10:2025 | ASVS 5.0.0 |
|---|---|---|---|
| `hive-lang-python` | CWE-95, CWE-502, CWE-78, CWE-330, CWE-327 | A02 Security Misconfiguration, A04 Cryptographic Failures, A05 Injection | V1 Encoding & Sanitization, V5 File Handling, V11 Cryptography, V13 Configuration |
| `hive-lang-js-ts` | CWE-94, CWE-1321, CWE-78, CWE-20, CWE-347 | A05 Injection, A01 Broken Access Control | V1 Encoding & Sanitization, V2 Validation & Business Logic, V4 API & Web Service, V9 Self-contained Tokens |

## hive-fix

`hive-fix` defines the method for Fix-mode remediation after a completed review: revalidate the high-confidence finding and root cause, make the narrowest complete change in the authorized copy, and leave diff/scanner verification to the worker. It complements (never replaces) the finding's `hive-vuln-*`, `hive-control-*`, or `hive-lang-*` guidance. The skill does not execute tests or publish a PR; explicit approval remains required. Runtime selection/wiring is separate from this skill document.

## Status

**Draft**, ahead of T-23 quality measurement. Not yet copied into a Pi
package build; `model_ids`/`catalog_version` wiring (and real
`skill_version` values — every HIVE skill uses a placeholder `"1.0.0"`
today) is tracked separately. `hive-lang-*` for other languages (Go, Rust,
PHP, etc.) is not yet written; D-23's shortlist for Go/Ruby
(`golang-security`, `rails-security-check`) is reserved for that future
work.
