---
name: hive-vuln-backdoors
description: Spot a hardcoded backdoor or hidden bypass during code review — a credential, debug flag, or special-cased identifier embedded in source that grants access or skips a security check outside the normal authentication/authorization path. Use when reviewing authentication, authorization, feature flags, and anything that branches on a literal constant compared against identity.
---

# Hardcoded Backdoors and Hidden Functionality

## Insecure pattern

A literal value embedded in source code — a username, API key, hash, token,
or "magic" header/parameter name — grants access, bypasses authentication,
or skips an authorization check, outside the product's normal credential
path. Unlike most vulnerability classes here, this one is about **intent
and reachability in production**, not a missing encoding or validation
step, so the review needs to establish both the literal comparison and
whether the code path that contains it is reachable outside development.

Patterns to check:

- A conditional that grants elevated access when a username, email, or
  parameter equals a hardcoded literal (`if username == "debug_admin"`, a
  special-cased tenant ID, a header checked against a constant string that
  is not derived from any secret or configuration).
- A hardcoded credential (API key, password hash, shared secret) compared
  directly in code, rather than looked up from the credential store — this
  overlaps with secret detection (gitleaks is the sole source for exposed
  secrets, M-08), but a *comparison* against a hardcoded hash or token for
  authentication purposes is a backdoor finding even when the literal
  itself is not flagged as a leaked secret pattern.
- A feature flag or environment check that is supposed to be
  development-only but has no server-side enforcement that it cannot be
  set to the "unlocked" value in production (e.g. trusting a client-sent
  header to enable a debug/admin mode).
- Commented-out or dead code that still contains a working bypass branch
  reachable through an unused-looking but still-wired route or parameter.

## Source → sink

1. **Source**: the literal comparison value itself, read directly from the
   source file (not derived from a runtime secret store).
2. **Path**: confirm the branch is reachable in the deployed build — not
   guarded by a build flag that strips it in production, and not inside a
   test-only or seed-data file that never ships.
3. **Sink**: the authentication/authorization decision or privileged action
   the branch grants.

## Common false positive

- The literal is a test fixture or seed-data value used only in the test
  suite (confirm by checking the file's location and whether it is
  imported by production code paths, not by the literal's name alone).
- The "special case" is a documented, intentional default for local
  development that is hard-disabled by an environment check the review can
  verify always evaluates false in the deployed configuration (e.g. a
  constant explicitly checked against `NODE_ENV !== 'development'`, not
  merely commented as "dev only").

## Reporting

This is always at least a high-confidence, high-severity finding when the
reachable path is confirmed (RN-27 treats a confirmed backdoor the same way
as a confirmed secret), because the impact is a full authentication or
authorization bypass by construction. `impact` must state exactly what the
literal unlocks and that the path is reachable in production; `fix_text`
recommends removing the special case entirely rather than hardening it.

## Sources

ASVS 5.0.0 V15 (Secure Coding); OWASP Top 10:2025 A08 (Software or Data
Integrity Failures); CWE-506, CWE-912.
