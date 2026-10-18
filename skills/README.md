# HIVE skills — hive-vuln-*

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

Status: **draft**, written for KAN-59 ahead of T-23 quality measurement. Not
yet copied into a Pi package build; `model_ids`/`catalog_version` wiring is
tracked separately.
