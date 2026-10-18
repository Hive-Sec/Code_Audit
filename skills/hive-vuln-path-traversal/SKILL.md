---
name: hive-vuln-path-traversal
description: Spot path traversal during code review — a filename or path built from attacker-influenced data that can escape the intended directory via "..", an absolute path, or a symlink. Use when reviewing file read, write, upload, download, or static-serving code.
---

# Path Traversal

## Insecure pattern

A file path is built by joining a base directory with an attacker-influenced
segment (query parameter, form field, header, a value read from a database
record another user controls) without rejecting `..` sequences, without
rejecting an absolute path that would override the base directory on join,
and without resolving the final path and checking that it still lives under
the intended base directory.

Sinks to check: file open/read/write/delete, static file serving
(`express.static`-style custom handlers, a controller that serves
`/files/:name`), archive extraction (zip/tar entries can contain `../` or an
absolute path — "zip slip"), template loading by name, and any API that
takes a filename and resolves it relative to a directory.

## Source → sink

1. **Source**: a filename or path segment from a request, an uploaded
   archive entry name, a value from a stored record.
2. **Path**: does the code normalize the path (resolve `.`/`..`, resolve
   symlinks) and then verify the result starts with the intended base
   directory, using a path-prefix check that cannot be fooled by a sibling
   directory sharing a prefix (`/var/app-data` vs. `/var/app-data-other`
   — a naive `startsWith` without a trailing separator is itself a finding)?
   A blocklist of the literal string `..` is not sufficient on its own:
   encoded variants (`%2e%2e`, double encoding, backslash on Windows)
   and absolute paths bypass a substring check.
3. **Sink**: the filesystem call that receives the joined/resolved path.

## Common false positive

- The "user-controlled" segment is actually constrained upstream to a fixed
  enum or a generated identifier (e.g. a UUID the application itself
  created) before reaching the join — confirm this by tracing the value to
  its origin, not by its variable name.
- The code already resolves the real path and checks the prefix correctly;
  a review that only checks for the string `..` without reading the
  resolution/verification step that follows produces a false positive.

## Reporting

`impact` names the base directory the code intends to confine access to and
the operation (read/write/delete/extract) the traversal reaches. `fix_text`
recommends resolving the path and verifying the base-directory prefix (with
a trailing separator), rather than only blocking the `..` substring.

## Sources

ASVS 5.0.0 V5 (File Handling); OWASP Top 10:2025 A01 (Broken Access
Control); CWE-22.
