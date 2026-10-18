---
name: hive-vuln-sqli
description: Spot SQL injection during code review — a query string built by concatenating or interpolating attacker-influenced data instead of using a parameterized query or a query builder's bound parameters. Use when reviewing any code that builds or runs a SQL statement, including raw queries issued through an ORM.
---

# SQL Injection

## Insecure pattern

A SQL (or SQL-like: HQL, JPQL, a NoSQL query language with its own injection
surface) statement is assembled by string concatenation, f-string/template
interpolation, or `%`/`.format()` formatting that includes a value the
attacker can influence, instead of a parameterized placeholder (`?`, `$1`,
`:name`) bound by the driver or ORM.

Look specifically at the "raw query" escape hatches every ORM provides —
these are where injected concatenation reappears in otherwise-parameterized
codebases:

- `db.raw(...)`, `connection.execute(f"...")`, `cursor.execute("..." % x)`,
  Sequelize/TypeORM `query()` with string interpolation, JPA/Hibernate
  `createQuery` with concatenation, Django `.raw()` or `.extra()`.
- Identifiers (table name, column name, `ORDER BY` direction) built from
  request input: parameterization does not cover identifiers, so these need
  an allowlist instead, and a raw-query review should still flag them.
- A stored procedure or dynamic SQL built inside the database itself
  (`EXECUTE`, `sp_executesql`) fed an unvalidated string.

## Source → sink

1. **Source**: request parameters, headers, a value read from another table
   that originated as user input, a filename, an exported/imported record.
2. **Path**: does the value reach the query string itself (the SQL text) or
   only a bound parameter value? A value passed as a bound parameter is not
   tainted, no matter how it got there. A value spliced into the query text
   before the driver sees it is tainted, even if it is later "sanitized" by
   a blocklist of characters.
3. **Sink**: the call that sends the assembled string to the database
   driver.

## Common false positive

- String concatenation builds a constant query template once at startup
  (no per-request input in the concatenated parts), and the actual request
  value is passed separately as a bound parameter. Read the full call, not
  just the first line that contains a `+` or an f-string.
- An ORM method name that sounds like raw SQL (`.raw()`, `.literal()`) but
  whose argument is itself built entirely from the ORM's own query-builder
  objects, which still parameterize before execution.
- A value is validated against a closed, fixed set before being placed into
  the query (e.g. an enum-backed `ORDER BY` direction checked with a literal
  allowlist in code) — this is the correct mitigation for an identifier that
  parameterization cannot cover, not a missing one.

## Reporting

`impact` names the parameter and the query it reaches; `fix_text` points to
the parameterized form the same driver or ORM already supports elsewhere in
the codebase, to keep the smallest possible diff (consistent with the Fix
mode constraint in §9.7).

## Sources

ASVS 5.0.0 V1 (Encoding & Sanitization); OWASP Top 10:2025 A05 (Injection);
CWE-89.
