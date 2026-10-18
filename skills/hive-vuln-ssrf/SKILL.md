---
name: hive-vuln-ssrf
description: Spot server-side request forgery during code review — the server makes an outbound HTTP(S) or other network request to a URL or host built from attacker-influenced data, without restricting the destination. Use when reviewing a webhook receiver, URL-fetch feature (avatar/import/preview), proxy, or any code that calls an HTTP client with a non-constant URL.
---

# Server-Side Request Forgery (SSRF)

## Insecure pattern

The application makes an outbound request (HTTP fetch, WebSocket connect, a
database/cache client pointed at a configurable host, DNS resolution used
to decide a destination) where the host, port, or full URL comes from
attacker-influenced data — a webhook target the user registers, a URL to
fetch and preview, an "import from URL" feature, a redirect followed
automatically — without confining the destination to an allowlist of known,
intended hosts.

This matters specifically because the server, unlike the end user's
browser, usually sits inside a trust boundary: it can reach the cloud
metadata endpoint (`169.254.169.254`), internal services with no
authentication of their own, and loopback/private address ranges (the exact
ranges the normalizer and runtime already deny for FETCH's own egress,
RNF-03, mirror the same risk here, one layer up in the client's code).

## Source → sink

1. **Source**: a URL or host/port the request, a stored webhook
   configuration, or an uploaded document (e.g. an XML external entity, an
   SVG with an external image reference — treat as SSRF when it triggers a
   server-side fetch) supplies.
2. **Path**: does the code validate the resolved destination (after DNS
   resolution, since a hostname can resolve to a private address even when
   the string itself looks public — DNS rebinding) against an allowlist of
   intended hosts and schemes, before making the request? A blocklist of
   `localhost`/`127.0.0.1` alone misses `0.0.0.0`, IPv6 loopback, decimal or
   octal IP encodings, and private ranges.
3. **Sink**: the HTTP client call, or any client library configured with
   that host (including an internal service client reused for an
   attacker-reachable purpose it was not designed for).
4. **Redirects**: a client that follows redirects automatically can be
   steered to an internal host by a first, allowed request that 302s
   elsewhere — check whether redirect targets are re-validated.

## Common false positive

- The URL is read from a configuration value the attacker cannot influence
  (an environment variable, an admin-only setting), not from request input.
- The code already resolves the destination and checks it against private
  and link-local ranges plus the specific cloud metadata address before
  connecting — confirm the check actually runs on the path taken, not in a
  helper that is defined but unused on this code path.

## Reporting

`impact` names what the server can reach (a specific internal service, the
cloud metadata endpoint, or an unbounded host) and the feature that exposes
it. `fix_text` recommends resolving the destination and checking an
allowlist of host/scheme (not a blocklist), re-checked after any redirect.

## Sources

ASVS 5.0.0 V4 (API & Web Service), V2 (Validation & Business Logic); OWASP
Top 10:2025 A01 (Broken Access Control); CWE-918.
