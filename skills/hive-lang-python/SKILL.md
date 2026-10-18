---
name: hive-lang-python
description: Language-specific review for Python (Flask, Django, FastAPI) — the APIs that look safe but are not, the framework's actual safe default, and the idiomatic fix, beyond the generic patterns the hive-vuln-* skills already cover. Use when reviewing Python source in a Flask, Django, or FastAPI project, or any Python code using eval/exec, pickle/yaml, subprocess, or a hashing/random primitive.
---

# Python (Flask / Django / FastAPI)

This skill adds language- and framework-specific detail on top of the
generic classes `hive-vuln-*` already covers (SQLi, command injection,
deserialization, XSS, SSRF). It does not repeat those — it tells you which
Python API is the sink for each, and which API is actually safe in this
ecosystem.

## APIs of interest and their safe counterpart

- **Dynamic execution**: `eval()`/`exec()` on any value derived from input —
  there is no safe way to eval untrusted input; `ast.literal_eval` only
  parses literals, it is not a general replacement. `assert` is not an
  authorization check: Python strips `assert` statements when run with
  `-O`, so `assert user.is_admin` is not enforcement.
- **Deserialization**: `pickle.loads`/`cPickle.loads`/`marshal.loads` on
  stored or received data is arbitrary code execution, not just a data risk
  — pickle has no "safe mode." `yaml.load` without `Loader=yaml.SafeLoader`
  (or `yaml.safe_load`) accepts `!!python/object` tags that execute code.
- **Command execution**: `os.system`, `os.popen`, and
  `subprocess.{run,call,Popen,check_output}` with `shell=True` interpret
  shell metacharacters in the argument. The safe idiom is `subprocess.run`
  with a list of arguments and `shell=False` (the default) — not
  `shlex.quote` plus `shell=True`, which is a weaker fallback.
- **Randomness and hashing**: `random.*` is not cryptographically secure —
  use the `secrets` module for tokens, session ids, or password-reset
  codes. A bare `hashlib.md5`/`sha1`/`sha256` call on a password is an
  unsalted fast hash — use `bcrypt`, `argon2-cffi`, or `passlib`, not a
  faster digest with a manually added salt.
- **XML**: `xml.etree.ElementTree.parse`/`lxml.etree.parse` on an untrusted
  file resolve external entities by default (XXE) — use `defusedxml`, or
  `lxml` with `resolve_entities=False`.

## Framework-specific idiom

- **Django**: `Model.objects.raw(...)` and `.extra(...)` accept a format
  string the same way a bare SQL string does — parameterize with `%s`
  placeholders and a params list/tuple, or prefer queryset methods
  (`.filter()`, `.get()`) entirely. `DEBUG = True` and a hardcoded
  `SECRET_KEY` are misconfiguration findings, not injection ones, but carry
  real impact (source/traceback disclosure; session and CSRF token
  forgery, since `SECRET_KEY` signs both).
- **Flask**: Jinja2 autoescapes by default — the finding is the same
  opt-outs `hive-vuln-xss` already lists (`|safe`, `Markup(...)`,
  `render_template_string` on a value built from request data, which also
  re-introduces SSTI, not only XSS).
- **FastAPI**: a Pydantic model on the handler signature is the validation
  boundary — a handler that reads from `request.json()`/`request.body()`
  directly instead of a typed parameter bypasses it entirely. Interactive
  docs (`/docs`, `/redoc`, `/openapi.json`) stay enabled by default and
  enumerate every route and schema for an attacker; this is a
  misconfiguration finding when left on in a production deployment config,
  not a Pydantic issue.

## Common false positive

- `pickle`/`yaml.load`/`eval` used only on a fixed, developer-authored
  string (a config constant, not derived from any request, stored record,
  or file read at runtime) is not a finding — confirm by tracing the
  argument's origin, the same rule `hive-vuln-xss` uses.
- A Django `.raw()`/`.extra()` call already uses `%s` placeholders with a
  separate params argument — correctly parameterized, not a finding, even
  though the API name alone is often flagged.

## Reporting

Cite the specific API (`pickle.loads`, `os.system`, `yaml.load` without a
safe loader) in `impact`, and the matching stdlib/framework replacement in
`fix_text` — not a generic "validate input" or "use a safer library."

## Sources

ASVS 5.0.0 V1 (Encoding & Sanitization), V5 (File Handling), V11
(Cryptography), V13 (Configuration); OWASP Top 10:2025 A02 (Security
Misconfiguration), A04 (Cryptographic Failures), A05 (Injection); CWE-95,
CWE-502, CWE-78, CWE-330, CWE-327.
