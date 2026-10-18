---
name: hive-vuln-command-injection
description: Spot OS command injection during code review — attacker-influenced data reaching a shell command, process spawn, or an API that implicitly invokes a shell. Use when reviewing code that shells out, builds a command line, or calls a library with a shell-equivalent mode.
---

# OS Command Injection

## Insecure pattern

Attacker-influenced data reaches a function that runs a command through a
shell, where shell metacharacters (`;`, `|`, `&&`, backticks, `$(...)`) let
the attacker append or chain commands, or reaches an argument list where a
flag-like value (`--something`) changes the invoked program's behavior.

Sinks to check:

- `os.system`, `subprocess.run(..., shell=True)`, `subprocess.Popen(cmd,
  shell=True)` in Python; `child_process.exec`/`execSync` in Node.js (as
  opposed to `execFile`/`spawn` with an argument array); `Runtime.exec`
  with a single concatenated string in Java; backticks or `` `cmd` `` /
  `system()`/`popen()` in Ruby, PHP, Perl, shell scripts.
- A library call that is not obviously "run a command" but spawns one
  internally — an image conversion, PDF generation, or archive tool called
  with a user-controlled filename or option string.
- A command built from a user-controlled value even when passed as an
  argument array (not through a shell): if that value is itself a flag the
  target program interprets (e.g. `--output=/etc/passwd` to a tool that
  accepts `--output`), this is still a finding, just not classic shell
  metacharacter injection — note the distinction in the finding.

## Source → sink

1. **Source**: filename, request parameter, a configuration value read from
   a per-tenant setting, a value from an uploaded file's contents or name.
2. **Path**: does the value reach the shell/program invocation as part of
   the command string (shell injection) or as a discrete argument the
   target program interprets as a flag (argument injection)? Both are
   findings; the mitigation differs (escaping vs. an explicit `--` separator
   or an allowlist of values).
3. **Sink**: the shell-spawning call itself.

## Common false positive

- The argument-array form (`execFile`, `spawn` without `shell: true`,
  `subprocess.run([...], shell=False)`) with a value that cannot start with
  `-`/`--` because it is validated against a fixed format first (e.g. a
  UUID). Confirm the validation actually runs before this call, not just
  that validation exists somewhere in the file.
- The command and all its arguments are hardcoded constants; only an
  environment variable set at deploy time varies, and that variable is not
  attacker-reachable within the product's trust model.

## Reporting

`impact` states whether the injection is through shell metacharacters or
through argument interpretation, and which sink function receives the
tainted value. `fix_text` recommends the argument-array form of the same
API already available in the language/framework, or an explicit allowlist
when the value must select an option.

## Sources

ASVS 5.0.0 V1 (Encoding & Sanitization); OWASP Top 10:2025 A05 (Injection);
CWE-78.
