---
name: hive-review
description: Review method that runs first, before any vulnerability- or language-specific check. Maps the codebase's attack surface, prioritizes where to spend the review budget, and records coverage (area x skill x result) so every finding traces back to the skill and normative identifier that produced it. Use once per analysis job, right after the scanners stage, before hive-vuln-*/hive-lang-*/hive-control-* skills examine anything.
---

# hive-review: context, surface, risk, sources/sinks, coverage

## Why this runs first

The worker attaches this skill to every analysis job together with whichever
`hive-vuln-*` (and, once written, `hive-lang-*`/`hive-control-*`) skills the
detected stack calls for. This skill does not decide if something is
vulnerable — each class-specific skill does that. This skill decides **where**
to look, in what order, and makes sure every place that was looked at (or
deliberately skipped) is recorded, so the job's coverage is auditable instead
of implicit.

## 1. Context

The scanners stage (gitleaks/Semgrep/Trivy/OSV-Scanner) and the stack detection that selected
which skills to attach already ran before this skill starts. Use `read`,
`grep`, `find`, `ls` to confirm that context against the actual tree — not to
redo stack detection, but to find where the stack's own conventions put entry
points (e.g. a `routes/`, `controllers/`, or `handlers/` directory; a
framework's router file; a queue consumer's registration point) before
mapping the surface in step 2.

## 2. Surface mapping

Walk the tree and classify what you find into:

- **Entry points**: HTTP routes/controllers, webhook receivers, queue/message
  consumers, scheduled jobs, CLI commands — anywhere external or
  attacker-influenced input first reaches application code.
- **Trust boundaries**: authentication checks, authorization/tenant checks,
  any point where a value crosses from "caller-supplied" to "trusted" without
  independent re-derivation.
- **Data stores and external calls**: ORM/raw SQL access, filesystem reads
  and writes, outbound HTTP calls, template/view rendering, deserialization
  of stored or received data — the sinks the `hive-vuln-*` skills check
  against.

Gate 1 (the job's confirmed scope) already restricts what the Pi tools can
read; do not try to map lockfiles, vendored dependencies, or generated code —
`finding_record`'s own scope check refuses evidence outside it anyway.

## 3. Risk prioritization

Spend the review budget on surface points that **both** cross a trust
boundary **and** reach a sink; a value that never leaves a trusted, internal
computation is low priority even if it technically touches a listed sink.
When the job's budget is limited, prioritize entry points reachable without
authentication, then those reachable by any authenticated user against
another tenant's or user's data, then internal-only paths.

## 4. Sources → sinks (the connecting method)

For each prioritized surface point, trace the path from where attacker- or
other-tenant-influenced data enters to where it reaches a sink, the same
three-step shape each `hive-vuln-*` skill uses (source, path, sink). This
skill supplies the walk; the class-specific skill supplies the judgment of
whether a given path is actually unsafe. Do not record a finding yourself —
hand the traced path to the matching `hive-vuln-*`/`hive-lang-*`/
`hive-control-*` skill and let it call `finding_record`.

## 5. Coverage

For every surface point examined against a skill, call:

```
coverage_record(area, skill_id, skill_version, result)
```

- `area`: a short, specific description of the surface point (e.g. `"POST
  /jobs: request body validation"`, not just a filename).
- `skill_id`: the exact `name` from that skill's own frontmatter (e.g.
  `hive-vuln-sqli`).
- `skill_version`: the skill's pinned content version. HIVE's own
  `hive-vuln-*`/`hive-review` skills are not yet version-tagged in their
  frontmatter (tracked in `skills/README.md`); use `"1.0.0"` until that
  wiring lands. A third-party skill (D-23) uses its pinned commit instead.
- `result`: `finding` when the traced path produced a `finding_record`,
  `clean` when it was traced and found safe, `not_applicable` when the area
  does not apply to this skill (e.g. a file with no file-write sink is
  `not_applicable` for `hive-vuln-path-traversal`).

There is no separate "surface map" tool. The surface map is the set of
distinct `area` values recorded this way; the coverage registry (RF-IA-14) is
the full set of `area` x `skill_id` x `result` entries. Both are derived from
the same calls, not written twice.

When a class-specific skill calls `finding_record`, it must also set that
call's `skill_id`, `skill_version`, and `cwe` fields — this is what lets a
finding trace back to the skill and the normative identifier that produced
it (RF-IA-14), the same way a `coverage_record` call does.

## Common gap to avoid

`coverage_record(result: "clean")` without having actually traced a path is
rubber-stamping, not coverage — it hides gaps instead of recording them. The
same evidentiary bar `finding_record` enforces (no evidence, no claim)
applies here: only record `clean` for an area you actually walked end to end
for that skill.

## Further reading

`references/surface-checklist.md` has a longer, concrete checklist of entry
points, trust boundaries, and sinks broken down by application shape (HTTP
API, background worker, CLI, webhook receiver). Read it only when the stack
at hand does not fit the examples above.

## Sources

Method structure follows the review-approach shape described in the OWASP
Code Review Guide (archived, CC BY-SA 4.0 — structure cited by name only, no
text copied, per D-22). Each class-specific check a `hive-vuln-*`,
`hive-lang-*`, or `hive-control-*` skill performs cites its own ASVS 5.0.0
chapter, OWASP Top 10:2025 category, and CWE number; this skill coordinates
them and does not repeat those citations.
