---
name: hive-lang-js-ts
description: Language-specific review for JavaScript/TypeScript (Express, NestJS, Next.js) — the APIs that look safe but are not, the framework's actual safe default, and the idiomatic fix, beyond the generic patterns the hive-vuln-* skills already cover. Use when reviewing JS/TS source in an Express, NestJS, or Next.js project, or any code using child_process, JSON parsing of a trusted-looking value, or a validation decorator/pipe.
---

# JavaScript / TypeScript (Express / NestJS / Next.js)

This skill adds language- and framework-specific detail on top of the
generic classes `hive-vuln-*` already covers. NestJS is also the framework
this product itself is built on (§9 of the spec) — this skill doubles as a
review lens for HIVE's own `src/app/` code, not only for customer
applications.

## APIs of interest and their safe counterpart

- **Dynamic execution and command injection**: `eval()`, `new
  Function(...)`, and `child_process.exec`/`execSync` interpret a string
  (as code, or as a shell command) built from input. `child_process.execFile`
  /`spawn` with an argument array does not invoke a shell and is the safe
  idiom — `exec` with `shlex`-style manual escaping is a weaker fallback,
  not equivalent.
- **Prototype pollution**: `JSON.parse` of attacker-controlled JSON is
  safe by itself, but a subsequent deep-merge/deep-assign utility (a
  hand-rolled recursive merge, or an outdated lodash `merge`/`merge.recursive`)
  that does not block the `__proto__`/`constructor`/`prototype` keys lets
  the parsed object pollute `Object.prototype`, which can affect unrelated
  code later in the same process.
- **TypeScript's type system is a compile-time check, not a runtime
  validator**: a `JSON.parse(...) as SomeDto` or an `any`/`unknown` cast
  gives no runtime guarantee that the parsed shape actually matches — the
  real validation boundary is a runtime schema (`class-validator`'s
  `ValidationPipe`, Zod, Joi), not the type annotation.
- **Regular expressions from user input or vulnerable patterns**: a regex
  built from request data (`new RegExp(userInput)`), or a hand-written
  pattern with nested quantifiers over attacker-controlled length input,
  risks ReDoS (catastrophic backtracking), which is a denial-of-service
  finding, not an injection one.
- **`jsonwebtoken` (and equivalents)**: `jwt.verify` called without an
  explicit `algorithms` option accepts whatever algorithm the token itself
  claims — a token signed with `alg: "none"`, or a token asking to be
  verified as HMAC against a key that is actually the server's RSA public
  key (algorithm confusion), can pass verification. Always pass an explicit
  `algorithms: [...]` allowlist. A missing `expiresIn` at signing time, or
  an `expiresIn` not re-checked by the verifying side, makes stolen tokens
  usable indefinitely.

## Framework-specific idiom

- **NestJS**: the `ValidationPipe` only enforces whitelist/rejection when
  configured with `whitelist: true`/`forbidNonWhitelisted: true` — without
  those options, extra fields on the DTO pass through silently (mass
  assignment). A `@UseGuards(...)` decorator missing from a controller or
  one specific route handler (rather than applied globally) is a function-
  level authorization gap; cross-check against `hive-control-authorization`
  for whether the guard, once present, actually re-derives tenant/object
  scope rather than only checking a role.
- **Express**: a custom middleware that re-implements auth/CORS instead of
  using the maintained equivalent (`helmet`, a scoped `cors()` config) is
  not a finding by itself, but any such reimplementation needs the same
  scrutiny as hand-rolled crypto — check it actually does what the
  maintained version guarantees (e.g. a CORS middleware that reflects the
  request's `Origin` header unconditionally defeats the same-origin intent
  it claims to enforce).
- **Next.js**: an API route or Server Action is a backend entry point with
  its own authorization requirements — a check present in the page
  component (client-side, or a server component's data fetch) does not
  protect the API route or Server Action reachable independently at the
  same URL/action id.

## Common false positive

- `child_process.exec` is called with a fully static string containing no
  request-derived or stored-record-derived substitution — not a finding;
  confirm by tracing every interpolated value back to its origin.
- A deep-merge utility is from a current library version that already
  blocks `__proto__`/`constructor` keys (most maintained libraries patched
  this) — verify the actual installed version's behavior, not the
  function's name alone.

## Reporting

Cite the specific API (`execSync`, `new Function`, the deep-merge call) in
`impact`, and the matching safe replacement (`execFile`/`spawn` with an
argument array, a prototype-pollution-safe merge, a runtime schema) in
`fix_text`.

## Sources

ASVS 5.0.0 V1 (Encoding & Sanitization), V2 (Validation & Business Logic),
V4 (API & Web Service), V9 (Self-contained Tokens); OWASP Top 10:2025 A05
(Injection), A01 (Broken Access Control); CWE-94, CWE-1321, CWE-78, CWE-20,
CWE-347.
