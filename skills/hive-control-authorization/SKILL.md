---
name: hive-control-authorization
description: Spot missing or incorrect authorization during code review — an endpoint or object access that trusts an identifier without re-checking whether the caller is actually allowed to act on it (BOLA/IDOR), a role check missing on a specific action, or a function-level check that an object-level one does not back up. Use when reviewing any handler that reads or writes a specific record by id, and any role- or permission-gated action.
---

# Authorization

## Insecure pattern

- **Missing object-level check (BOLA/IDOR)**: the handler authenticates the
  caller and loads a record by an id taken from the request (path,
  query, or body), but never confirms that record belongs to the caller's
  own account/tenant — any authenticated caller can read or modify another
  user's or tenant's data by changing the id. This is HIVE's own central
  risk too: every query in this codebase must carry `tenant_id` and run
  under RLS (see §7 of the spec) — this skill is the review lens for
  confirming that, not only for customer code.
- **Function-level check present, object-level check absent**: an endpoint
  correctly requires the "admin" or "owner" role to call it at all, but
  does not then confirm the specific object acted on belongs to that
  caller's scope — role gets you in the door, object ownership decides what
  you can touch, and a review that stops at the role check misses the gap.
- **Role/permission check only in the UI or only on the "happy path"
  endpoint** — a second, equivalent endpoint (a bulk-action, an export, an
  internal/legacy route) that reaches the same effect without the same
  check.
- **Authorization decision based on a client-supplied field** (a `role` or
  `isAdmin` field read from the request body or a JWT claim the server does
  not itself control/verify) instead of a server-side lookup.

## Source → sink

1. **Source**: an identifier (object id, tenant id, role claim) the request
   supplies, whether directly in the URL/body or indirectly through a token
   claim.
2. **Path**: trace whether the handler re-derives the caller's actual scope
   server-side (from the authenticated session/tenant, not from the
   request) and cross-checks it against the object's owning
   tenant/user before the action, independent of any role check already
   passed.
3. **Sink**: the read or write on the specific object.

## Common false positive

- The object-level check happens at a layer the review did not initially
  trace into (a repository/DB layer that itself filters by tenant — e.g.
  RLS enforced by `SET LOCAL` at the transaction level) rather than inside
  the handler itself. Confirm by tracing the actual query the ORM issues,
  not by assuming the handler must do it directly.
- The endpoint is intentionally public/shared data with no owner concept
  (a catalog, a public listing) — object-level authorization does not apply
  because there is no narrower scope to check against.

## Reporting

`impact` names the specific cross-tenant/cross-user scenario (object id X
belonging to another account, reachable how) rather than a generic
"missing authorization." `fix_text` points at re-deriving scope server-side
and checking it at the data-access layer, matching however the rest of the
codebase already enforces this (e.g. RLS) rather than inventing a one-off
check in the handler.

## Sources

ASVS 5.0.0 V8 (Authorization); OWASP Top 10:2025 A01 (Broken Access
Control); CWE-862, CWE-863, CWE-639.
