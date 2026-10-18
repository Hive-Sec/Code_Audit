---
name: hive-vuln-deserialization
description: Spot insecure deserialization during code review — attacker-influenced bytes deserialized with a format or library that can instantiate arbitrary types or trigger code execution during loading. Use when reviewing session storage, caching, message queues, inter-service payloads, or any code that calls a deserializer on externally sourced data.
---

# Insecure Deserialization

## Insecure pattern

Data the attacker can influence — a cookie, a cache entry another process
can write, a message queue payload, an uploaded file, an inter-service
request body — is deserialized with a format or library whose deserializer
can be made to instantiate arbitrary classes, call arbitrary constructors or
setters, or otherwise run code as a side effect of loading the data, rather
than a safe-by-construction format (plain JSON into a known, closed schema).

Format/library sinks that carry this risk and need a security-aware
configuration or should be avoided entirely for attacker-reachable data:

- Python `pickle.loads`/`cPickle`, `yaml.load` (without `SafeLoader`).
- Java native serialization (`ObjectInputStream.readObject`), Jackson
  polymorphic typing enabled without a class allowlist, XStream, Kryo.
- PHP `unserialize()` on attacker-influenced input (PHP object injection).
- Ruby `Marshal.load`, `YAML.load` (vs. `YAML.safe_load`).
- .NET `BinaryFormatter`, `NetDataContractSerializer`, or a JSON
  deserializer with `TypeNameHandling` enabled without a binder allowlist.
- XML parsing that resolves external entities (XXE): technically a
  different mechanism, same family — the parser must disable external
  entity and DTD resolution for any attacker-reachable XML input.

## Source → sink

1. **Source**: a cookie or session token, a cache/queue entry, an uploaded
   file, a webhook or inter-service payload — anything deserialized that an
   attacker (including a user of a different tenant, or an attacker who
   gained write access to a shared cache) could have written.
2. **Path**: is the value deserialized directly, or does it first pass
   through a signature/MAC check that only a trusted party could have
   produced? A signed-and-verified payload deserialized with an otherwise
   risky library is a materially different, lower-severity finding than an
   unsigned one — note which applies.
3. **Sink**: the deserializing call.

## Common false positive

- The deserializer only ever receives data this same process just
  serialized (a round-trip through local disk, not through anything an
  attacker can reach) — confirm by tracing where the bytes come from, not
  by the deserializer's name.
- The library is one of the risky ones listed above, but the specific call
  already uses its safe mode (`yaml.safe_load`, `YAML.safe_load`, a Jackson
  `ObjectMapper` without polymorphic typing enabled, a JSON binder
  allowlist) — read the actual configuration, not just the import.

## Reporting

`impact` names the library/format and whether the input is signed.
`fix_text` recommends the safe-mode equivalent of the same library when one
exists, or switching to a closed-schema format (plain JSON with explicit,
non-polymorphic types) when it does not.

## Sources

ASVS 5.0.0 V5 (File Handling), V15 (Secure Coding); OWASP Top 10:2025 A08
(Software or Data Integrity Failures); CWE-502.
