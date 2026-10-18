---
name: hive-control-authentication
description: Spot authentication-mechanism weaknesses during code review — credential storage, login flow, session issuance, password reset/account recovery, and MFA enforcement. Use when reviewing a login handler, password/credential storage code, a password-reset or account-recovery flow, or any step-up/MFA check.
---

# Authentication

## Insecure pattern

This skill reviews the *mechanism*, not a single bad call: a login flow can
look correct step by step and still fail because one of its supporting
pieces is weak. Check:

- **Credential storage**: a password hashed with a fast, general-purpose
  hash (MD5, SHA-1, a bare SHA-256) instead of a slow, salted KDF
  (bcrypt/scrypt/Argon2/PBKDF2 with a modern work factor), or stored
  reversibly (encrypted instead of hashed) with no reason the plaintext is
  ever needed again.
- **Session issuance after login does not rotate the session identifier** —
  a pre-login session id stays valid after authentication (session
  fixation), letting an attacker who planted a session id before login
  reuse it afterward.
- **Password reset / account recovery token** that is predictable
  (sequential, timestamp-derived, short), not bound to the specific account
  it was issued for, reusable after being consumed, or that does not expire
  on a short window.
- **MFA/step-up enforced only at one entry point** — a second factor checked
  on the login form but not re-checked before a sensitive action (changing
  the recovery email, disabling MFA itself), or a step-up flag set
  client-side and trusted server-side without re-verification.
- **Account enumeration**: login, registration, or password-reset responses
  (or their timing) reveal whether an account exists, through a different
  error message or a detectably different response time for "wrong
  password" versus "no such account."

Credential comparisons that are hardcoded bypasses, or a dev-only backdoor
left in an auth check, are `hive-vuln-backdoors`'s domain, not this skill's —
this skill covers the mechanism's design, not a planted shortcut around it.

## Source → sink

1. **Source**: the credential or recovery material the user presents
   (password, reset token, MFA code, remembered-session cookie).
2. **Path**: trace how it is stored, compared (constant-time for secrets),
   and how long the resulting trust (a session, a step-up flag) is
   considered valid without re-checking the original factor.
3. **Sink**: the point downstream where the request is treated as
   authenticated (or as having passed step-up) without re-verifying the
   original credential.

## Common false positive

- A fast hash is used for a value that is not a long-term credential (a
  short-lived, random, server-generated token checked once) — the slow-KDF
  requirement is about user-chosen secrets with real entropy risk, not every
  hashed value in the system.
- The reset/recovery token's apparent predictability is mitigated by a
  separate, unpredictable, server-side binding (e.g. it must match a
  session that was already authenticated) that the review did not
  initially notice — verify the actual binding, not just the token's shape.

## Reporting

`impact` states which property breaks (storage strength, fixation, token
reuse/predictability, missing re-verification) rather than a generic "weak
auth." `fix_text` names the standard primitive (the specific KDF, session
rotation on privilege change) instead of "use a secure method."

## Sources

ASVS 5.0.0 V6 (Authentication), V7 (Session Management); OWASP Top 10:2025
A07 (Authentication Failures); CWE-287, CWE-640, CWE-384.
