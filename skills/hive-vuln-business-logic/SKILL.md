---
name: hive-vuln-business-logic
description: Spot business-logic flaws during code review — a workflow, state machine, or multi-step process that an out-of-order call, a skipped step, or a negative/overflowing value can bypass, even though every individual step validates correctly in isolation. Use when reviewing checkout/payment flows, multi-step approval or state transitions, coupon/credit logic, and anything with a client-influenced quantity or price.
---

# Business Logic Vulnerabilities

## Insecure pattern

Unlike injection classes, a business-logic flaw has no single unsafe
function call to grep for: each step of a workflow can be individually
correct and still let an attacker reach an outcome the workflow was not
meant to allow, by reordering calls, repeating a step, skipping one, or
supplying a value the server trusts without re-deriving it. In HIVE's own
domain (§7, §8), the same class of risk applies to credit reservation and
job-state transitions, so this skill doubles as a review lens for that code,
not only for customer applications.

Patterns to check:

- **Server trusts a client-supplied price, quantity, or total** instead of
  recomputing it server-side from the catalog/ledger — a negative quantity,
  a currency-precision rounding exploit, or a client-sent discount value
  changes the charged amount.
- **State machine reachable out of order**: an endpoint that performs the
  "step 3" action does not check that steps 1 and 2 for this entity were
  actually completed, or re-checks a precondition against a value that can
  change between check and use (a race: two concurrent requests both read
  "balance sufficient" before either debits it — TOCTOU).
- **A limit enforced once, not idempotently**: a one-time coupon, a signup
  bonus, or a rate limit enforced only at the UI layer or only on the first
  of several equivalent endpoints that reach the same effect.
- **Multi-tenant or multi-step cross-reference missing**: step 2 of a flow
  trusts an identifier it received from step 1 without re-verifying that
  the identifier still belongs to the same tenant/user/session that started
  the flow (this overlaps with the authorization layer, §9.7
  `hive-control-*`, when the gap is specifically about object ownership).

## Source → sink

1. **Source**: any client-controlled value that influences price, quantity,
   limit, or the order of calls — including replaying or parallelizing
   requests the client already has permission to send once.
2. **Path**: trace whether the value is re-derived or re-checked
   server-side at the point the state actually changes, not only earlier in
   the flow, and whether the check-then-use sequence is atomic (a single
   transaction or an equivalent lock) rather than two separate reads.
3. **Sink**: the state-changing write (a debit, an order confirmation, a
   status transition) that assumed the earlier check still held.

## Common false positive

- The flow is in fact fully idempotent and the "replay" produces no
  additional effect (e.g. a second identical request is rejected because
  the underlying record already transitioned and the handler checks the
  current state, not just a flag set once at the start).
- The value in question is bounded elsewhere by a database constraint or an
  application-level invariant that makes the specific bypass path
  unreachable — verify this by reading the constraint, not by assuming
  "there's probably a check somewhere."

## Reporting

Business-logic findings need a concrete scenario in `impact` (the specific
sequence of calls or the specific value that breaks the invariant), because
there is no single insecure API name to cite. `confidence` should reflect
whether the review traced an actual reachable sequence (high) or is
flagging a workflow shape that merely looks risky without a traced path
(medium or low, per RN-26/RN-27 bands).

## Sources

ASVS 5.0.0 V2 (Validation & Business Logic); OWASP Top 10:2025 A06
(Insecure Design); CWE-840.
