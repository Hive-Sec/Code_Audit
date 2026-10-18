---
name: hive-control-input-validation
description: Spot missing or misordered input validation during code review — a value used before it is validated, validation by blocklist instead of allowlist, or validation that runs before canonicalization so an encoded/alternate form slips through. Use when reviewing a request DTO/schema, any handler that parses external input before validating it, and any point where encoding or normalization happens near a validation check.
---

# Input Validation

## Insecure pattern

Each specific injection sink (SQL, shell, path, SSRF target, HTML output)
has its own `hive-vuln-*` skill; this skill covers the validation
*discipline* that should sit upstream of all of them:

- **Blocklist instead of allowlist**: rejecting a list of known-bad
  characters/patterns instead of accepting only a known-good shape (a
  specific charset, length, format, or enum). A blocklist is inherently
  incomplete — the next encoding or variant the author did not think of
  gets through.
- **Validation after canonicalization is missing, or runs in the wrong
  order**: a value is checked against a blocklist or allowlist *before*
  decoding (URL-decoding, Unicode normalization, path resolution), so an
  encoded or alternate-form payload passes validation and only becomes
  dangerous after a later decode/normalize step the validator never saw.
- **Validation exists but is not actually enforced on the path that
  matters**: a framework-level schema (DTO class, request validator)
  validates the typed field the handler reads, but a second code path
  reads the same data from a raw request object, bypassing the schema
  entirely (common when a framework's validation pipe is scoped to one
  route or one parameter source and the handler also reads from another).
- **Type confusion at the boundary**: a field typed as a number/boolean in
  the schema but the underlying parser accepts a string, array, or object
  in that position (common in loosely-typed JSON parsing), changing
  downstream logic that assumed the narrower type.

## Source → sink

1. **Source**: any external input — request body/query/headers, a file
   being parsed, a message from a queue.
2. **Path**: trace whether validation runs on every path that reads this
   input (not just the "main" one), and whether it runs *after* any
   decoding/canonicalization step rather than before it.
3. **Sink**: wherever the now-"validated" value is trusted downstream
   without the specific sink's own check (which is the matching
   `hive-vuln-*` skill's job, not this one's).

## Common false positive

- The field is validated by the type system itself in a way that makes a
  blocklist/allowlist distinction moot (a strictly-typed enum deserialized
  by a schema library that rejects anything outside the enum at parse
  time, not after the fact).
- A second-looking "raw" read of the request is actually dead code or is
  itself re-validated before use — trace to the actual use, not just the
  read.

## Reporting

`impact` names the specific bypass shape (which encoding/variant passes the
check, or which code path skips the schema). `fix_text` recommends
allowlist validation at the boundary, performed after any
decoding/canonicalization, rather than "add more input sanitization."

## Sources

ASVS 5.0.0 V2 (Validation & Business Logic), V1 (Encoding & Sanitization);
OWASP Top 10:2025 A05 (Injection); CWE-20, CWE-179.
