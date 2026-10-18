---
name: hive-vuln-csrf
description: Spot missing or broken CSRF protection during code review — a state-changing request authenticated only by an ambient credential (cookie) with no per-request token or equivalent origin check. Use when reviewing a state-changing endpoint (POST/PUT/PATCH/DELETE, or a GET with side effects) and its session/auth setup.
---

# Cross-Site Request Forgery (CSRF)

## Insecure pattern

A request that changes state (creates, updates, deletes, transfers,
changes a password or email) is authenticated only by a cookie the browser
attaches automatically to any cross-origin request, with no additional,
unguessable, per-session or per-request value the attacker's page cannot
read or predict, and no equivalent check (strict `SameSite` cookie
attribute combined with no token, or an origin/referer check for
state-changing requests).

This is largely mitigated by framework defaults today, so the finding is
almost always one of:

- CSRF protection explicitly disabled for a route or for the whole app
  (`csrf(AbstractHttpConfigurer::disable)`, `@csrf_exempt`,
  `skip_before_action :verify_authenticity_token`, `protect_from_forgery
  with: :null_session` applied too broadly) without the API instead relying
  on a non-cookie credential (bearer token in a header, which a cross-site
  page cannot attach) to justify the exemption.
- A GET endpoint that has a side effect (a "one-click unsubscribe" link
  that actually deletes something), which CSRF protection conventionally
  does not cover because GET is assumed idempotent.
- A custom token implementation that does not tie the token to the
  session (so an attacker who obtains any valid token, even from their own
  session, can use it against a victim) or that accepts the token from a
  place a cross-origin request can still set (e.g. read from a
  non-`HttpOnly`, readable-by-any-origin source instead of compared against
  a session-bound value).

## Source → sink

1. **Source**: the attacker's own page, which can make the victim's browser
   send a cross-origin request carrying the victim's cookies.
2. **Path**: does the targeted endpoint require a value the attacker's page
   cannot read or set (a session-bound CSRF token, a custom header a simple
   cross-origin form cannot add) before performing the state change?
3. **Sink**: the state-changing handler itself.

## Common false positive

- The exemption is on an endpoint authenticated by a bearer token read from
  an `Authorization` header (not a cookie): a cross-origin form cannot set
  a custom header, so CSRF does not apply to that specific endpoint — this
  is a legitimate, common pattern for stateless JSON APIs, not a finding by
  itself. Confirm the endpoint truly has no cookie-based session fallback.
- `SameSite=Strict` or `Lax` is set on the session cookie and the request
  method/navigation type this endpoint relies on is actually covered by
  that attribute's behavior in the browsers the product targets.

## Reporting

`impact` names the state-changing action and confirms whether the endpoint
authenticates via cookie (CSRF-relevant) or a header-only bearer token
(usually not). `fix_text` recommends the framework's built-in CSRF
protection rather than a custom token scheme.

## Sources

ASVS 5.0.0 V4 (API & Web Service), V7 (Session Management); OWASP Top 10:2025 A01 (Broken Access Control); CWE-352.
